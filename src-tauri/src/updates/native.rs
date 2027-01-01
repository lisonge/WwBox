use super::{Offer, Release, UpdateError, package};
use crate::{events::UpdateDownloadChanged, host::Host, locale};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    path::Path,
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri_specta::Event;
use wuwa_protocol::{DownloadFailure, UpdateCheck, UpdateDownload, UpdateDownloadRequest};

#[derive(Default)]
pub struct Native {
    state: Mutex<NativeState>,
    cancel: Mutex<Option<Arc<AtomicBool>>>,
}

#[derive(Default)]
struct NativeState {
    offer: Option<Offer>,
    latest_version: Option<String>,
    last_check: Option<Value>,
    deferred_at: Option<String>,
}

impl NativeState {
    fn checked(&mut self, package: super::CheckedPackage) {
        if self.latest_version.as_ref() != Some(&package.latest_version) {
            self.deferred_at = None;
        }
        self.latest_version = Some(package.latest_version);
        self.offer = package.offer;
        self.last_check =
            Some(json!({"status": "checked", "at": chrono::Local::now().to_rfc3339()}));
    }
}

impl Native {
    fn offer(&self, version: &str) -> Result<Offer> {
        let offer = self
            .state
            .lock()
            .unwrap()
            .offer
            .clone()
            .context("no update offer")?;
        ensure!(offer.validate()?.version == version, "update offer changed");
        Ok(offer)
    }
    pub fn defer(&self, version: &str) {
        let mut state = self.state.lock().unwrap();
        if state
            .offer
            .as_ref()
            .is_some_and(|offer| offer.manifest.version == version)
        {
            state.deferred_at = Some(chrono::Local::now().to_rfc3339());
        }
    }
    #[cfg(test)]
    pub fn diagnostics(&self) -> Value {
        let state = self.state.lock().unwrap();
        json!({
            "enabled": super::ENABLED,
            "lastCheck": state.last_check,
            "latestVersion": state.latest_version,
            "updateAvailable": state.latest_version.as_ref().map(|_| state.offer.is_some()),
            "deferred": state.offer.as_ref().map(|_| state.deferred_at.is_some()),
            "deferredAt": state.deferred_at,
        })
    }
    pub fn cancel(&self) {
        if let Some(flag) = self.cancel.lock().unwrap().as_ref() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

impl Host {
    pub async fn check_native(&self) -> Result<UpdateCheck> {
        let current = self.app.package_info().version.to_string();
        let language = locale::resolved_language(self.settings.lock().unwrap().desktop.language);
        self.native.state.lock().unwrap().last_check = Some(json!({"status": "checking"}));
        let offer = tauri::async_runtime::spawn_blocking(move || {
            super::check("wwbox-setup", &current, language.as_str())
        })
        .await?;
        match offer {
            Ok(package) => {
                let release = package
                    .offer
                    .as_ref()
                    .map(|s| s.manifest.update_offer(&self.app.package_info().version))
                    .transpose()?;
                self.native.state.lock().unwrap().checked(package);
                Ok(UpdateCheck::Checked { release })
            }
            Err(error) => {
                let result = super::check_error(&error);
                let mut check = json!(result);
                check["at"] = json!(chrono::Local::now().to_rfc3339());
                self.native.state.lock().unwrap().last_check = Some(check);
                Ok(result)
            }
        }
    }

    pub fn download_native(self: &Arc<Self>, request: UpdateDownloadRequest) -> Result<()> {
        let offer = self.native.offer(&request.version)?;
        let attempt = request.attempt_id;
        let flag = Arc::new(AtomicBool::new(false));
        {
            let mut active = self.native.cancel.lock().unwrap();
            ensure!(active.is_none(), "update already downloading");
            *active = Some(flag.clone());
        }
        let worker = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let emit = |data| {
                let _ = UpdateDownloadChanged(data).emit(&worker.app);
            };
            let downloaded = std::cell::Cell::new(0u64);
            let result = package::download(&worker.dir, &offer, &flag, |received, total| {
                downloaded.set(received);
                emit(UpdateDownload::Downloading {
                    attempt_id: attempt.clone(),
                    received: received as f64,
                    total: total.map(|size| size as f64),
                });
            });
            let event = if flag.load(Ordering::Relaxed) {
                UpdateDownload::Cancelled {
                    attempt_id: attempt,
                    received: 0.0,
                }
            } else if result.is_ok() {
                UpdateDownload::Ready {
                    attempt_id: attempt,
                    received: downloaded.get() as f64,
                }
            } else {
                let failure = if result.as_ref().is_err_and(|e| {
                    matches!(
                        e.downcast_ref::<UpdateError>(),
                        Some(UpdateError::IntegrityFailed)
                    )
                }) {
                    DownloadFailure::IntegrityFailed
                } else {
                    DownloadFailure::DownloadFailed
                };
                UpdateDownload::Failed {
                    attempt_id: attempt,
                    received: 0.0,
                    failure,
                }
            };
            emit(event);
            *worker.native.cancel.lock().unwrap() = None;
        });
        Ok(())
    }

    pub fn restart_native(&self, version: &str) -> Result<()> {
        self.require_idle()?;
        let offer = self.native.offer(version)?;
        let source = self
            .dir
            .join("updates")
            .join(format!("native-{version}"))
            .join("setup.exe");
        launch_installer(&offer.manifest, &source)?;
        self.app.exit(0);
        Ok(())
    }
}
pub fn launch_installer(manifest: &Release, source: &Path) -> Result<()> {
    ensure!(
        !cfg!(debug_assertions),
        wuwa_protocol::HostError::new(wuwa_protocol::ErrorCode::NativeInstallDisabled)
    );
    let target = std::env::current_exe()?;
    installer_command(
        manifest,
        source,
        target.parent().context("install directory")?,
    )?
    .spawn()?;
    Ok(())
}

pub(super) fn installer_command(
    manifest: &Release,
    source: &Path,
    install_dir: &Path,
) -> Result<std::process::Command> {
    use std::os::windows::process::CommandExt;
    let release = manifest.validate()?;
    ensure!(
        release.installer.as_deref() == Some("nsis"),
        "unsupported native installer"
    );
    ensure!(source.is_file(), "missing installer");
    let mut command = std::process::Command::new(source);
    // NSIS passive upgrade: preserve shortcuts, restart on success, use the existing directory.
    // /D must be the final, unquoted argument, including when the directory contains spaces.
    command.args(["/P", "/UPDATE", "/R"]);
    let mut directory = std::ffi::OsString::from("/D=");
    directory.push(install_dir);
    command.raw_arg(directory);
    Ok(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::updates::CheckedPackage;

    fn available(version: &str) -> CheckedPackage {
        CheckedPackage {
            latest_version: version.into(),
            offer: Some(Offer {
                package_name: "wwbox-setup".into(),
                manifest: serde_json::from_value(json!({
                    "schemaVersion": 2,
                    "version": version,
                    "installer": "nsis"
                }))
                .unwrap(),
                tarball: String::new(),
                integrity: String::new(),
            }),
        }
    }

    #[test]
    fn deferral_is_specific_to_the_offered_version() {
        let native = Native::default();
        assert!(native.diagnostics()["updateAvailable"].is_null());
        native.state.lock().unwrap().checked(available("0.5.0"));
        native.defer("0.4.1");
        assert_eq!(native.diagnostics()["deferred"], false);
        native.defer("0.5.0");
        native.state.lock().unwrap().checked(available("0.5.0"));
        let snapshot = native.diagnostics();
        assert_eq!(snapshot["lastCheck"]["status"], "checked");
        assert_eq!(snapshot["latestVersion"], "0.5.0");
        assert_eq!(snapshot["deferred"], true);
        assert!(snapshot["deferredAt"].is_string());
        native.state.lock().unwrap().checked(available("0.5.1"));
        assert_eq!(native.diagnostics()["deferred"], false);
        assert!(native.diagnostics()["deferredAt"].is_null());
        native.state.lock().unwrap().checked(CheckedPackage {
            latest_version: "0.4.1".into(),
            offer: None,
        });
        assert_eq!(native.diagnostics()["updateAvailable"], false);
        assert_eq!(native.diagnostics()["latestVersion"], "0.4.1");
    }
}
