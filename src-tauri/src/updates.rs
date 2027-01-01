mod frontend;
#[cfg(test)]
mod lifecycle_tests;
mod native;
mod package;

use crate::net;
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
pub use frontend::Frontend;
pub use native::Native;
use semver::Version;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use wuwa_protocol::{UpdateHistoryEntry, UpdateNotes, UpdateOffer};

pub const PROTOCOL: u32 = wuwa_protocol::PROTOCOL_MAJOR;
pub const ENABLED: bool = !cfg!(debug_assertions);

#[derive(Debug, PartialEq, Eq)]
enum UpdateError {
    NativeUpgradeRequired,
    NotConfigured,
    InvalidManifest,
    IntegrityFailed,
}
impl std::fmt::Display for UpdateError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::NativeUpgradeRequired => "nativeUpgradeRequired",
            Self::NotConfigured => "updateNotConfigured",
            Self::InvalidManifest => "invalidManifest",
            Self::IntegrityFailed => "integrityFailed",
        })
    }
}
impl std::error::Error for UpdateError {}

pub fn require_enabled() -> Result<()> {
    ensure!(ENABLED, UpdateError::NotConfigured);
    Ok(())
}

fn registry(language: &str) -> &'static str {
    if language == "zh-CN" {
        "https://registry.npmmirror.com"
    } else {
        "https://registry.npmjs.org"
    }
}
pub fn capabilities() -> BTreeMap<String, u32> {
    [
        ("game.channel", 1),
        ("achievement.network", 2),
        ("diagnostics.export", 1),
        ("quest.local", 1),
        ("achievement.archives", 1),
        ("frontend.update", 1),
        ("native.update", 1),
        ("native.update.defer", 1),
    ]
    .into_iter()
    .map(|(key, version)| (key.to_owned(), version))
    .collect()
}
fn empty_notes() -> UpdateNotes {
    UpdateNotes::Text(String::new())
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Release {
    pub schema_version: u32,
    pub version: String,
    #[serde(default = "empty_notes")]
    pub notes: UpdateNotes,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub history: BTreeMap<Version, UpdateNotes>,
    #[serde(default)]
    pub installer: Option<String>,
    #[serde(default)]
    pub protocol_major: u32,
    #[serde(default)]
    pub required_capabilities: BTreeMap<String, u32>,
}
impl Release {
    pub fn update_offer(&self, current: &Version) -> Result<UpdateOffer> {
        let target = Version::parse(&self.version)?;
        let history = self
            .history
            .iter()
            .rev()
            .filter(|&(version, _)| current < version && version < &target)
            .map(|(version, notes)| UpdateHistoryEntry {
                version: version.to_string(),
                notes: notes.clone(),
            })
            .collect();
        Ok(UpdateOffer {
            version: self.version.clone(),
            notes: self.notes.clone(),
            history,
        })
    }

    pub fn validate(&self) -> Result<Self> {
        let release = self;
        ensure!(release.schema_version == 2, "unsupported update manifest");
        semver::Version::parse(&release.version)?;
        Ok(self.clone())
    }
}
pub fn compatible(release: &Release) -> bool {
    let available = capabilities();
    release.protocol_major == PROTOCOL
        && release
            .required_capabilities
            .iter()
            .all(|(key, version)| available.get(key).is_some_and(|v| v >= version))
}
#[derive(Clone)]
pub struct Offer {
    package_name: String,
    pub manifest: Release,
    pub tarball: String,
    integrity: String,
}
impl Offer {
    pub fn validate(&self) -> Result<Release> {
        if self.package_name == "wwbox-setup" {
            ensure!(
                self.manifest.installer.as_deref() == Some("nsis"),
                "unsupported native installer"
            );
        }
        self.manifest.validate()
    }
}
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PackageMetadata {
    name: String,
    version: String,
    update_manifest: Release,
    dist: PackageDist,
}
#[derive(Deserialize)]
struct PackageDist {
    tarball: String,
    integrity: String,
}
struct CheckedPackage {
    latest_version: String,
    offer: Option<Offer>,
}

fn metadata_offer(bytes: &[u8], package_name: &str, current: &str) -> Result<CheckedPackage> {
    let metadata: PackageMetadata = serde_json::from_slice(bytes)?;
    let release = metadata.update_manifest.validate()?;
    ensure!(
        metadata.name == package_name && metadata.version == release.version,
        "package identity mismatch"
    );
    ensure!(
        reqwest::Url::parse(&metadata.dist.tarball)?.scheme() == "https",
        "update requires HTTPS"
    );
    let digest = metadata
        .dist
        .integrity
        .strip_prefix("sha512-")
        .context("missing archive integrity")?;
    ensure!(
        STANDARD.decode(digest)?.len() == 64,
        "invalid archive integrity"
    );
    if semver::Version::parse(&release.version)? <= semver::Version::parse(current)? {
        return Ok(CheckedPackage {
            latest_version: metadata.version,
            offer: None,
        });
    }
    if metadata.name == "wwbox-ui" && !compatible(&release) {
        bail!(UpdateError::NativeUpgradeRequired);
    }
    let offer = Offer {
        package_name: metadata.name,
        manifest: metadata.update_manifest,
        tarball: metadata.dist.tarball,
        integrity: metadata.dist.integrity,
    };
    offer.validate()?;
    Ok(CheckedPackage {
        latest_version: metadata.version,
        offer: Some(offer),
    })
}
fn check(package_name: &str, current: &str, language: &str) -> Result<CheckedPackage> {
    ensure!(
        matches!(package_name, "wwbox-ui" | "wwbox-setup"),
        "unknown update package"
    );
    require_enabled()?;
    let url = format!("{}/{package_name}/latest", registry(language));
    let bytes = net::bytes(&url, 4 * 1024 * 1024)?;
    metadata_offer(&bytes, package_name, current).map_err(|error| {
        if matches!(
            error.downcast_ref::<UpdateError>(),
            Some(UpdateError::NativeUpgradeRequired)
        ) {
            error
        } else {
            error.context(UpdateError::InvalidManifest)
        }
    })
}

pub fn check_error(error: &anyhow::Error) -> wuwa_protocol::UpdateCheck {
    use wuwa_protocol::UpdateCheck;
    if let Some(http) = error.downcast_ref::<reqwest::Error>() {
        if http.is_timeout() {
            return UpdateCheck::CheckTimeout;
        }
        if let Some(status) = http.status() {
            return if status == reqwest::StatusCode::NOT_FOUND {
                UpdateCheck::ManifestMissing
            } else {
                UpdateCheck::HttpError {
                    http_status: status.as_u16(),
                }
            };
        }
    }
    match error.downcast_ref::<UpdateError>() {
        Some(UpdateError::NotConfigured) => UpdateCheck::UpdateNotConfigured,
        Some(UpdateError::InvalidManifest) => UpdateCheck::InvalidManifest,
        _ => UpdateCheck::NetworkError,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn current_ui_requires_supported_capture_commands() {
        let mut value: serde_json::Value =
            serde_json::from_str(include_str!("../../config/ui-release.json")).unwrap();
        value["schemaVersion"] = json!(2);
        value["version"] = json!("1.0.0");
        let ui: Release = serde_json::from_value(value).unwrap();
        assert!(compatible(&ui));
        assert_eq!(ui.required_capabilities["game.channel"], 1);
        assert_eq!(ui.required_capabilities["achievement.network"], 2);
        assert_eq!(ui.required_capabilities["diagnostics.export"], 1);
        assert_eq!(ui.required_capabilities["quest.local"], 1);
    }

    #[test]
    fn readable_manifest_and_capability_negotiation() {
        let value = json!({"schemaVersion":2,"version":"1.1.0","notes":{"en":"Release notes","zh-CN":"更新说明"},"protocolMajor":PROTOCOL,"requiredCapabilities":{"achievement.archives":1}});
        let mut release: Release = serde_json::from_value(value.clone()).unwrap();
        release.validate().unwrap();
        assert_eq!(
            serde_json::to_value(&release.notes).unwrap(),
            value["notes"]
        );
        assert!(compatible(&release));
        release.protocol_major = PROTOCOL - 1;
        assert!(!compatible(&release));
        release.protocol_major = PROTOCOL;
        release.required_capabilities.insert("unknown".into(), 1);
        assert!(!compatible(&release));
    }

    #[test]
    fn native_update_history_only_includes_skipped_versions_in_descending_order() {
        let mut release: Release = serde_json::from_value(json!({
            "schemaVersion": 2, "version": "1.11.0", "notes": {"en": "Latest"},
            "history": {
                "1.1.0": "Older",
                "1.2.0": "Installed",
                "1.9.0": "First",
                "1.10.0": {"en": "Second", "zh-CN": "第二版"},
                "1.11.0": "Duplicate",
                "1.12.0": "Future"
            }
        }))
        .unwrap();
        let offer = |release: &Release, current: &str| {
            serde_json::to_value(
                release
                    .update_offer(&Version::parse(current).unwrap())
                    .unwrap(),
            )
            .unwrap()
        };
        assert_eq!(
            offer(&release, "1.2.0"),
            json!({
                "version": "1.11.0", "notes": {"en": "Latest"},
                "history": [
                    {"version": "1.10.0", "notes": {"en": "Second", "zh-CN": "第二版"}},
                    {"version": "1.9.0", "notes": "First"}
                ]
            })
        );
        let single = json!({"version": "1.11.0", "notes": {"en": "Latest"}});
        assert_eq!(offer(&release, "1.10.0"), single);
        release.history.clear();
        assert_eq!(offer(&release, "1.2.0"), single);
    }

    #[test]
    fn check_errors_distinguish_missing_feed_and_server_failure() {
        use std::io::{Read, Write};
        for status in [404, 503] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut stream, _) = listener.accept().unwrap();
                let mut request = [0; 4096];
                assert!(stream.read(&mut request).unwrap() > 0);
                write!(
                    stream,
                    "HTTP/1.1 {status} Error\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                )
                .unwrap();
            });
            let error = reqwest::blocking::Client::builder()
                .no_proxy()
                .build()
                .unwrap()
                .get(format!("http://{address}/manifest.json"))
                .send()
                .unwrap()
                .error_for_status()
                .unwrap_err();
            let error = anyhow::Error::new(error).context("HTTP response status");
            let expected = if status == 404 {
                json!({"status":"manifestMissing"})
            } else {
                json!({"status":"httpError","httpStatus":503})
            };
            assert_eq!(serde_json::to_value(check_error(&error)).unwrap(), expected);
            server.join().unwrap();
        }
        assert_eq!(
            serde_json::to_value(check_error(
                &anyhow::Error::new(UpdateError::InvalidManifest).context("check package")
            ))
            .unwrap(),
            json!({"status":"invalidManifest"})
        );
    }
}
