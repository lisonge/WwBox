use super::{Release, UpdateError, compatible, package};
use crate::{host::Host, locale, net, storage};
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::AtomicBool},
};
use wuwa_protocol::{FrontendFailure, FrontendPhase, FrontendStatus};

enum Status {
    Idle,
    Checking,
    Downloading(u64),
    Ready(String),
    Current,
    Failed(FrontendFailure),
}

impl Host {
    pub fn check_frontend(self: &Arc<Self>) {
        if !super::ENABLED {
            return;
        }
        {
            let mut status = self.frontend.status.lock().unwrap();
            if matches!(*status, Status::Checking | Status::Downloading(_)) {
                return;
            }
            *status = Status::Checking;
        }
        let host = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let language =
                locale::resolved_language(host.settings.lock().unwrap().desktop.language);
            if let Err(error) = host.frontend.check(&host.dir, &language) {
                let code = match error.downcast_ref::<UpdateError>() {
                    Some(UpdateError::NativeUpgradeRequired) => {
                        FrontendFailure::NativeUpgradeRequired
                    }
                    Some(UpdateError::NotConfigured) => FrontendFailure::UpdateNotConfigured,
                    _ => FrontendFailure::CheckFailed,
                };
                host.frontend.set_status(Status::Failed(code));
            }
        });
    }
}

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Selection {
    pub(super) active: Option<String>,
    pub(super) previous: Option<String>,
    pub(super) pending: Option<String>,
    pub(super) trying: Option<String>,
}
pub struct Frontend {
    bundled_version: String,
    #[cfg(debug_assertions)]
    local_ui: bool,
    root: PathBuf,
    selected: Mutex<Option<String>>,
    status: Mutex<Status>,
}
impl Frontend {
    pub fn new(data: &Path) -> Result<Arc<Self>> {
        Self::load(data, !cfg!(debug_assertions))
    }
    pub(super) fn load(data: &Path, use_downloaded: bool) -> Result<Arc<Self>> {
        #[cfg(debug_assertions)]
        let version = crate::debug_ui::version().context("Read Debug frontend/version.txt")?;
        #[cfg(not(debug_assertions))]
        let version = include_str!("../../../dist/version.txt");
        Self::load_with_bundled(data, use_downloaded, version.trim())
    }
    pub(super) fn load_with_bundled(
        data: &Path,
        use_downloaded: bool,
        bundled_version: &str,
    ) -> Result<Arc<Self>> {
        let service = Arc::new(Self {
            bundled_version: bundled_version.to_owned(),
            #[cfg(debug_assertions)]
            local_ui: !use_downloaded,
            root: data.join("frontend"),
            selected: Mutex::new(None),
            status: Mutex::new(Status::Idle),
        });
        if !use_downloaded {
            return Ok(service);
        }
        let mut selection = service.selection();
        // A candidate that never reported ready is not selected again on the next launch.
        if selection.trying.take().is_some() {
            selection.pending = None;
        }
        let bundled = semver::Version::parse(bundled_version)?;
        let candidate = [&selection.pending, &selection.active, &selection.previous]
            .into_iter()
            .flatten()
            .filter_map(|version| {
                let parsed = semver::Version::parse(version).ok()?;
                (parsed > bundled && service.validate(version).is_ok())
                    .then(|| (parsed, version.clone()))
            })
            .max_by(|a, b| a.0.cmp(&b.0))
            .map(|(_, version)| version);
        *service.selected.lock().unwrap() = candidate.clone();
        if candidate.is_some() && candidate == selection.pending {
            selection.trying = candidate;
        } else {
            selection.active = candidate;
            selection.pending = None;
        }
        service.save(&selection)?;
        Ok(service)
    }
    fn selection(&self) -> Selection {
        storage::read(&self.root.join("active.json"))
            .ok()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default()
    }
    pub(super) fn save(&self, selection: &Selection) -> Result<()> {
        storage::write(
            &self.root.join("active.json"),
            &serde_json::to_value(selection)?,
        )
    }
    pub fn version(&self) -> String {
        #[cfg(debug_assertions)]
        if self.local_ui {
            return crate::debug_ui::version().unwrap_or_else(|_| self.bundled_version.clone());
        }
        self.selected
            .lock()
            .unwrap()
            .clone()
            .unwrap_or_else(|| self.bundled_version.clone())
    }
    pub(super) fn directory(&self, version: &str) -> Result<PathBuf> {
        semver::Version::parse(version)?;
        net::relative(&self.root.join("releases"), version)
    }
    fn validate(&self, version: &str) -> Result<()> {
        let directory = self.directory(version)?;
        let manifest: Release =
            serde_json::from_value(storage::read(&directory.join("manifest.json"))?)?;
        let release = manifest.validate()?;
        ensure!(
            release.version == version && compatible(&release),
            "incompatible frontend"
        );
        ensure!(
            directory.join("index.html").is_file(),
            "missing frontend entry"
        );
        Ok(())
    }
    pub fn asset(&self, path: &str) -> Option<(Vec<u8>, String)> {
        let version = self.selected.lock().unwrap().clone()?;
        let directory = self.directory(&version).ok()?;
        let file = path.trim_start_matches('/').trim_end_matches('/');
        let file = if file.is_empty() { "index.html" } else { file };
        net::relative(&directory, file).ok()?;
        let (path, data) = [file, "index.html"].into_iter().find_map(|file| {
            let path = net::relative(&directory, file).ok()?;
            let data = fs::read(&path).ok()?;
            Some((path, data))
        })?;
        Some((
            data,
            mime_guess::from_path(path)
                .first_or_octet_stream()
                .to_string(),
        ))
    }
    pub fn uses_downloaded(&self) -> bool {
        self.selected.lock().unwrap().is_some()
    }
    pub fn needs_confirmation(&self) -> bool {
        self.selection().trying.is_some()
    }
    pub fn ready(&self, version: &str) -> Result<()> {
        ensure!(self.version() == version, "frontend ready version mismatch");
        let mut selection = self.selection();
        if selection.trying.as_deref() == Some(version) {
            selection.previous = selection.active.take();
            selection.active = Some(version.to_owned());
            selection.pending = None;
            selection.trying = None;
            self.save(&selection)?;
            self.set_status(Status::Current);
        }
        Ok(())
    }
    pub fn recover(&self) -> Result<()> {
        let mut selection = self.selection();
        let candidate = if selection.trying.is_some() {
            selection.active.clone()
        } else {
            selection.previous.take()
        };
        let recovered = candidate.filter(|v| self.validate(v).is_ok());
        selection.active = recovered.clone();
        selection.pending = None;
        selection.trying = None;
        *self.selected.lock().unwrap() = recovered;
        self.save(&selection)
    }
    pub fn apply(&self) -> Result<()> {
        let mut selection = self.selection();
        let version = selection.pending.clone().context("no frontend update")?;
        self.validate(&version)?;
        selection.trying = Some(version.clone());
        self.save(&selection)?;
        *self.selected.lock().unwrap() = Some(version);
        Ok(())
    }
    pub fn install(&self, archive: &Path, manifest: &Release) -> Result<()> {
        let release = manifest.validate()?;
        ensure!(compatible(&release), "incompatible frontend");
        let destination = self.directory(&release.version)?;
        package::extract_package(archive, &destination, manifest, &AtomicBool::new(false))?;
        self.validate(&release.version)?;
        let mut selection = self.selection();
        selection.pending = Some(release.version.clone());
        self.save(&selection)?;
        self.set_status(Status::Ready(release.version));
        Ok(())
    }

    fn check(&self, dir: &Path, language: &str) -> Result<()> {
        let Some(offer) = super::check("wwbox-ui", &self.version(), language)?.offer else {
            self.set_status(Status::Current);
            return Ok(());
        };
        let path = package::download(dir, &offer, &AtomicBool::new(false), |received, _| {
            self.set_status(Status::Downloading(received))
        })?;
        self.install(&path, &offer.manifest)
    }
    pub fn status(&self) -> FrontendStatus {
        let mut result = FrontendStatus {
            status: FrontendPhase::Idle,
            current_version: self.version(),
            version: None,
            code: None,
            received: None,
        };
        result.status = match &*self.status.lock().unwrap() {
            Status::Idle => FrontendPhase::Idle,
            Status::Checking => FrontendPhase::Checking,
            Status::Current => FrontendPhase::Current,
            Status::Ready(version) => {
                result.version = Some(version.clone());
                FrontendPhase::Ready
            }
            Status::Downloading(received) => {
                result.received = Some(*received as f64);
                FrontendPhase::Downloading
            }
            Status::Failed(code) => {
                result.code = Some(*code);
                FrontendPhase::Failed
            }
        };
        result
    }
    fn set_status(&self, status: Status) {
        *self.status.lock().unwrap() = status;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn status_only_includes_fields_for_the_current_phase() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let frontend = Frontend::load_with_bundled(&dir, true, "1.0.0").unwrap();
        for (status, expected) in [
            (Status::Checking, json!({"status":"checking"})),
            (
                Status::Downloading(42),
                json!({"status":"downloading","received":42.0}),
            ),
            (
                Status::Ready("1.1.0".into()),
                json!({"status":"ready","version":"1.1.0"}),
            ),
            (
                Status::Failed(FrontendFailure::NativeUpgradeRequired),
                json!({"status":"failed","code":"nativeUpgradeRequired"}),
            ),
            (Status::Current, json!({"status":"current"})),
        ] {
            frontend.set_status(status);
            let mut expected = expected;
            expected["currentVersion"] = json!("1.0.0");
            assert_eq!(serde_json::to_value(frontend.status()).unwrap(), expected);
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
