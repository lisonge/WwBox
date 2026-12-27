use crate::{net, storage};
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use semver::Version;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha512};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, atomic::AtomicBool},
};
use wuwa_protocol::{UpdateHistoryEntry, UpdateNotes, UpdateOffer};

pub const PROTOCOL: u32 = wuwa_protocol::PROTOCOL_MAJOR;
pub const ENABLED: bool = !cfg!(debug_assertions);

pub fn registry(language: &str) -> &'static str {
    if language == "zh-CN" {
        "https://registry.npmmirror.com"
    } else {
        "https://registry.npmjs.org"
    }
}
pub fn capabilities() -> BTreeMap<String, u32> {
    [
        "achievement.capture",
        "achievement.archives",
        "achievement.export",
        "wegame",
        "frontend.update",
        "native.update",
    ]
    .into_iter()
    .map(|key| (key.to_owned(), 1))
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
fn metadata_offer(bytes: &[u8], package_name: &str, current: &str) -> Result<Option<Offer>> {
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
        return Ok(None);
    }
    if metadata.name == "wwbox-ui" && !compatible(&release) {
        bail!("nativeUpgradeRequired");
    }
    let offer = Offer {
        package_name: metadata.name,
        manifest: metadata.update_manifest,
        tarball: metadata.dist.tarball,
        integrity: metadata.dist.integrity,
    };
    offer.validate()?;
    Ok(Some(offer))
}
pub fn check(package_name: &str, current: &str, language: &str) -> Result<Option<Offer>> {
    ensure!(
        matches!(package_name, "wwbox-ui" | "wwbox-setup"),
        "unknown update package"
    );
    ensure!(ENABLED, "updateNotConfigured");
    let url = format!("{}/{package_name}/latest", registry(language));
    let bytes = net::bytes(&url, 4 * 1024 * 1024)?;
    metadata_offer(&bytes, package_name, current).map_err(|error| {
        if error.to_string() == "nativeUpgradeRequired" {
            error
        } else {
            error.context("invalidManifest")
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
    match error.to_string().as_str() {
        "updateNotConfigured" => UpdateCheck::UpdateNotConfigured,
        "invalidManifest" => UpdateCheck::InvalidManifest,
        _ => UpdateCheck::NetworkError,
    }
}
fn verify_archive(path: &Path, integrity: &str) -> Result<()> {
    let mut file = fs::File::open(path)?;
    let mut hash = Sha512::new();
    std::io::copy(&mut file, &mut hash)?;
    ensure!(
        format!("sha512-{}", STANDARD.encode(hash.finalize())) == integrity,
        "integrityFailed"
    );
    Ok(())
}
pub fn download(
    dir: &Path,
    offer: &Offer,
    cancel: &AtomicBool,
    progress: impl Fn(u64, Option<u64>),
) -> Result<PathBuf> {
    let release = offer.validate()?;
    let cache = if offer.package_name == "wwbox-setup" {
        "native"
    } else {
        "frontend"
    };
    let folder = dir
        .join("updates")
        .join(format!("{cache}-{}", release.version));
    fs::create_dir_all(&folder)?;
    let destination = folder.join("package.tgz");
    if !destination.exists() || verify_archive(&destination, &offer.integrity).is_err() {
        let partial = folder.join("download.part");
        let result = net::download_package(&offer.tarball, &partial, cancel, &progress)
            .and_then(|_| verify_archive(&partial, &offer.integrity));
        if let Err(error) = result {
            let _ = fs::remove_file(partial);
            return Err(error);
        }
        if destination.exists() {
            fs::remove_file(&destination)?;
        }
        fs::rename(partial, &destination)?;
    } else {
        let size = fs::metadata(&destination)?.len();
        progress(size, Some(size));
    }
    net::check(cancel)?;
    if offer.package_name == "wwbox-setup" {
        extract_package(&destination, &folder, &offer.manifest, cancel)?;
        ensure!(folder.join("setup.exe").is_file(), "missing installer");
        Ok(folder.join("setup.exe"))
    } else {
        Ok(destination)
    }
}
fn extract_package(
    archive: &Path,
    destination: &Path,
    manifest: &Release,
    cancel: &AtomicBool,
) -> Result<()> {
    let decoder = flate2::read::GzDecoder::new(fs::File::open(archive)?);
    let mut archive = tar::Archive::new(decoder);
    for entry in archive.entries()? {
        net::check(cancel)?;
        let mut entry = entry?;
        ensure!(
            entry.header().entry_type().is_file(),
            "unexpected package entry"
        );
        let path = entry
            .path()?
            .to_str()
            .context("invalid package path")?
            .to_owned();
        if path == "package/package.json"
            || path == "package/README.md"
            || path == "package/LICENSE"
        {
            ensure!(
                entry.size() <= 4 * 1024 * 1024,
                "package metadata too large"
            );
            continue;
        }
        let name = path
            .strip_prefix("package/dist/")
            .context("unexpected package path")?;
        if name == "manifest.json" {
            continue;
        }
        let target = net::relative(destination, name)?;
        fs::create_dir_all(target.parent().unwrap())?;
        std::io::copy(&mut entry, &mut fs::File::create(&target)?)?;
    }
    storage::write(
        &destination.join("manifest.json"),
        &serde_json::to_value(manifest)?,
    )?;
    Ok(())
}

#[derive(Default, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Selection {
    active: Option<String>,
    previous: Option<String>,
    pending: Option<String>,
    trying: Option<String>,
}
pub struct Frontend {
    bundled_version: String,
    #[cfg(debug_assertions)]
    local_ui: bool,
    root: PathBuf,
    selected: Mutex<Option<String>>,
    status: Mutex<Value>,
}
impl Frontend {
    pub fn new(data: &Path) -> Result<Arc<Self>> {
        Self::load(data, !cfg!(debug_assertions))
    }
    fn load(data: &Path, use_downloaded: bool) -> Result<Arc<Self>> {
        #[cfg(debug_assertions)]
        let version = crate::debug_ui::version().context("Read Debug frontend/version.txt")?;
        #[cfg(not(debug_assertions))]
        let version = include_str!("../../dist/version.txt");
        Self::load_with_bundled(data, use_downloaded, version.trim())
    }
    fn load_with_bundled(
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
            status: Mutex::new(json!({"status":"idle"})),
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
    fn save(&self, selection: &Selection) -> Result<()> {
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
    fn directory(&self, version: &str) -> Result<PathBuf> {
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
            self.set_status(json!({"status":"current"}));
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
        extract_package(archive, &destination, manifest, &AtomicBool::new(false))?;
        self.validate(&release.version)?;
        let mut selection = self.selection();
        selection.pending = Some(release.version.clone());
        self.save(&selection)?;
        self.set_status(json!({"status":"ready","version":release.version}));
        Ok(())
    }
    pub fn status(&self) -> Value {
        let mut value = self.status.lock().unwrap().clone();
        value["currentVersion"] = json!(self.version());
        value
    }
    pub fn set_status(&self, value: Value) {
        *self.status.lock().unwrap() = value;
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

fn installer_command(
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
                stream.read(&mut request).unwrap();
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
            serde_json::to_value(check_error(&anyhow::anyhow!("invalidManifest"))).unwrap(),
            json!({"status":"invalidManifest"})
        );
    }
}

#[cfg(test)]
mod lifecycle_tests {
    use super::*;
    use std::io::Read;
    fn append(
        builder: &mut tar::Builder<flate2::write::GzEncoder<fs::File>>,
        name: &str,
        bytes: &[u8],
    ) {
        let mut header = tar::Header::new_gnu();
        header.set_size(bytes.len() as u64);
        header.set_mode(0o644);
        header.set_entry_type(tar::EntryType::Regular);
        header.as_mut_bytes()[..name.len()].copy_from_slice(name.as_bytes());
        header.set_cksum();
        builder.append(&header, bytes).unwrap();
    }
    fn archive(root: &Path, name: &str, body: &[u8], manifest: &Release) -> PathBuf {
        fs::create_dir_all(root).unwrap();
        let path = root.join("package.tgz");
        let encoder = flate2::write::GzEncoder::new(
            fs::File::create(&path).unwrap(),
            flate2::Compression::default(),
        );
        let mut builder = tar::Builder::new(encoder);
        append(&mut builder, "package/package.json", b"{}");
        append(
            &mut builder,
            "package/dist/manifest.json",
            &serde_json::to_vec(manifest).unwrap(),
        );
        append(&mut builder, &format!("package/dist/{name}"), body);
        builder.into_inner().unwrap().finish().unwrap();
        path
    }
    fn package(root: &Path, name: &str, version: &str) -> (PathBuf, Release) {
        let body = b"test frontend";
        let release = Release {
            schema_version: 2,
            version: version.into(),
            notes: empty_notes(),
            history: BTreeMap::new(),
            installer: None,
            protocol_major: PROTOCOL,
            required_capabilities: BTreeMap::new(),
        };
        let path = archive(root, name, body, &release);
        (path, release)
    }
    #[test]
    fn registry_language_and_package_identity() {
        assert_eq!(registry("zh-CN"), "https://registry.npmmirror.com");
        for language in ["zh-TW", "en", "ja", "ko", "de", "es", "fr", "pt", "th"] {
            assert_eq!(registry(language), "https://registry.npmjs.org");
        }
        let release = Release {
            schema_version: 2,
            version: "1.10.0".into(),
            history: BTreeMap::new(),
            notes: wuwa_protocol::UpdateNotes::Localized(BTreeMap::from([(
                "en".into(),
                "Release notes".into(),
            )])),
            installer: Some("nsis".into()),
            protocol_major: 0,
            required_capabilities: BTreeMap::new(),
        };
        let metadata = json!({"name":"wwbox-setup","version":"1.10.0","updateManifest":release.clone(),"dist":{"tarball":"https://registry.npmmirror.com/wwbox-setup/-/wwbox-setup-1.10.0.tgz","integrity":format!("sha512-{}", STANDARD.encode([0;64]))}});
        let parse = |value: &Value, current: &str| {
            metadata_offer(&serde_json::to_vec(value).unwrap(), "wwbox-setup", current)
        };
        let offer = parse(&metadata, "1.2.0").unwrap().unwrap();
        assert!(offer.tarball.starts_with("https://registry.npmmirror.com/"));
        assert!(matches!(
            offer.validate().unwrap().notes,
            wuwa_protocol::UpdateNotes::Localized(_)
        ));
        assert!(parse(&metadata, "1.10.0").unwrap().is_none());
        assert!(parse(&metadata, "2.0.0").unwrap().is_none());
        for (field, value) in [("name", json!("wwbox-ui")), ("version", json!("1.11.0"))] {
            let mut changed = metadata.clone();
            changed[field] = value;
            assert!(parse(&changed, "1.0.0").is_err());
        }
        let mut changed = metadata.clone();
        changed["dist"]["tarball"] = json!("http://example.org/setup.tgz");
        assert!(parse(&changed, "1.0.0").is_err());
        changed = metadata.clone();
        changed["updateManifest"]["version"] = json!("invalid");
        assert!(parse(&changed, "1.0.0").is_err());
    }
    #[test]
    fn package_integrity_and_extraction() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let (path, manifest) = package(&root, "index.html", "1.0.0");
        let digest = format!(
            "sha512-{}",
            STANDARD.encode(Sha512::digest(fs::read(&path).unwrap()))
        );
        verify_archive(&path, &digest).unwrap();
        extract_package(&path, &root.join("out"), &manifest, &AtomicBool::new(false)).unwrap();
        assert_eq!(
            fs::read(root.join("out/index.html")).unwrap(),
            b"test frontend"
        );
        assert!(
            extract_package(&path, &root.join("out"), &manifest, &AtomicBool::new(true)).is_err()
        );
        fs::write(&path, b"modified archive").unwrap();
        assert!(verify_archive(&path, &digest).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    #[ignore = "run after scripts/desktop/package-release.test.ts creates pnpm packages"]
    fn real_pnpm_packages_install() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR"))
            .parent()
            .unwrap()
            .join("artifacts/npm-update-test/artifacts/release");
        for (kind, name) in [("frontend", "wwbox-ui"), ("native", "wwbox-setup")] {
            let path = root.join(kind).join(format!("{name}-1.2.3.tgz"));
            let mut tar =
                tar::Archive::new(flate2::read::GzDecoder::new(fs::File::open(&path).unwrap()));
            let mut manifest = None;
            for entry in tar.entries().unwrap() {
                let mut entry = entry.unwrap();
                if entry.path().unwrap() == Path::new("package/dist/manifest.json") {
                    let mut bytes = Vec::new();
                    entry.read_to_end(&mut bytes).unwrap();
                    manifest = Some(serde_json::from_slice::<Release>(&bytes).unwrap());
                }
            }
            let manifest = manifest.unwrap();
            let destination = root.join(kind).join("extracted");
            extract_package(&path, &destination, &manifest, &AtomicBool::new(false)).unwrap();
            if kind == "native" {
                let update = manifest
                    .update_offer(&Version::parse("1.1.10").unwrap())
                    .unwrap();
                assert_eq!(update.history.len(), 1);
                assert_eq!(update.history[0].version, "1.2.2");
                assert_eq!(
                    fs::read(destination.join("setup.exe")).unwrap(),
                    b"Test installer"
                );
            } else {
                let service = Frontend::load(&root.join("client"), true).unwrap();
                service.install(&path, &manifest).unwrap();
                service.apply().unwrap();
                assert_eq!(
                    service.asset("/index.html").unwrap().0,
                    b"<html>Test UI</html>"
                );
            }
        }
    }
    #[test]
    fn frontend_install_ready_restart_and_failed_candidate() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let service = Frontend::load(&root, true).unwrap();
        let bundled = service.version();
        let (path, release) = package(&root, "index.html", "1.0.0");
        service.install(&path, &release).unwrap();
        assert_eq!(service.version(), bundled);
        service.apply().unwrap();
        assert!(service.needs_confirmation());
        service.ready("1.0.0").unwrap();
        assert!(!service.needs_confirmation());
        let next = Frontend::load(&root, true).unwrap();
        assert_eq!(next.version(), "1.0.0");
        let (path, release) = package(&root, "index.html", "1.1.0");
        next.install(&path, &release).unwrap();
        next.apply().unwrap();
        // Restart before ready rolls back to the last confirmed UI.
        let recovered = Frontend::load(&root, true).unwrap();
        assert_eq!(recovered.version(), "1.0.0");
        assert!(recovered.asset("/index.html").is_some());
        let (path, release) = package(&root, "../escape.js", "1.2.0");
        assert!(recovered.install(&path, &release).is_err());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn startup_selects_newest_compatible_ui_and_prefers_bundled_on_ties() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let initial = Frontend::load_with_bundled(&root, true, "0.1.1000").unwrap();
        for version in ["0.1.1500", "0.1.2000", "0.1.3000"] {
            let (path, release) = package(&root, "index.html", version);
            initial.install(&path, &release).unwrap();
        }
        let selection = Selection {
            active: Some("0.1.2000".into()),
            previous: Some("0.1.1500".into()),
            pending: Some("0.1.3000".into()),
            trying: None,
        };
        for (bundled, expected, downloaded) in [
            ("0.1.1000", "0.1.3000", true),
            ("0.1.3000", "0.1.3000", false),
            ("0.1.4000", "0.1.4000", false),
        ] {
            initial.save(&selection).unwrap();
            let next = Frontend::load_with_bundled(&root, true, bundled).unwrap();
            assert_eq!(next.version(), expected);
            assert_eq!(next.uses_downloaded(), downloaded);
        }
        let manifest_path = initial.directory("0.1.3000").unwrap().join("manifest.json");
        let mut manifest = storage::read(&manifest_path).unwrap();
        manifest["protocolMajor"] = json!(PROTOCOL + 1);
        storage::write(&manifest_path, &manifest).unwrap();
        initial.save(&selection).unwrap();
        let next = Frontend::load_with_bundled(&root, true, "0.1.1000").unwrap();
        assert_eq!(next.version(), "0.1.2000");
        initial.save(&selection).unwrap();
        let next = Frontend::load_with_bundled(&root, true, "0.1.2500").unwrap();
        assert_eq!(next.version(), "0.1.2500");
        assert!(!next.uses_downloaded());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn failed_pending_ui_falls_back_to_newer_bundled_ui() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let service = Frontend::load_with_bundled(&root, true, "0.1.1000").unwrap();
        let (path, release) = package(&root, "index.html", "0.1.2000");
        service.install(&path, &release).unwrap();
        service.apply().unwrap();
        service.ready("0.1.2000").unwrap();
        let (path, release) = package(&root, "index.html", "0.1.4000");
        service.install(&path, &release).unwrap();
        service.apply().unwrap();
        let next = Frontend::load_with_bundled(&root, true, "0.1.3000").unwrap();
        assert_eq!(next.version(), "0.1.3000");
        assert!(!next.uses_downloaded());
        assert!(!next.needs_confirmation());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn downloaded_frontend_resolves_assets_and_spa_routes() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let service = Frontend::load(&root, true).unwrap();
        assert!(service.asset("/settings").is_none());
        let (path, release) = package(&root, "index.html", "1.0.0");
        service.install(&path, &release).unwrap();
        service.apply().unwrap();
        let directory = service.directory("1.0.0").unwrap();
        fs::create_dir_all(directory.join("assets")).unwrap();
        fs::write(directory.join("assets/app.js"), b"updated script").unwrap();
        fs::write(directory.join("help.html"), b"help page").unwrap();
        fs::create_dir_all(directory.join("nested")).unwrap();
        fs::write(directory.join("nested/index.html"), b"nested page").unwrap();

        for route in [
            "/",
            "/index.html",
            "/settings",
            "/achievement",
            "/achievement/s/1.EAAAA",
            "/map/s/1.BAgF",
            "/achievement/export/",
            "/unknown/page",
        ] {
            let (data, mime) = service.asset(route).unwrap();
            assert_eq!(data, b"test frontend", "{route}");
            assert_eq!(mime, "text/html", "{route}");
        }
        assert_eq!(
            service.asset("/assets/app.js").unwrap().0,
            b"updated script"
        );
        assert_eq!(service.asset("/help.html").unwrap().0, b"help page");
        assert_eq!(
            service.asset("/nested/index.html").unwrap().0,
            b"nested page"
        );
        assert_eq!(service.asset("/help").unwrap().0, b"test frontend");
        assert_eq!(service.asset("/nested/").unwrap().0, b"test frontend");
        assert!(service.asset("/../outside").is_none());

        fs::remove_file(directory.join("index.html")).unwrap();
        // No downloaded response leaves the bundled Tauri response intact.
        assert!(service.asset("/settings").is_none());
        assert!(service.asset("/index.html").is_none());
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn native_setup_uses_nsis_upgrade_arguments() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let (_, mut release) = package(&root, "setup.exe", "1.0.0");
        let source = root.join("setup.exe");
        fs::write(&source, b"test frontend").unwrap();
        release.installer = Some("nsis".into());
        let offer = release.clone();
        let command =
            installer_command(&offer, &source, Path::new(r"C:\Test App\呜呜工具箱")).unwrap();
        assert_eq!(command.get_program(), source.as_os_str());
        let arguments: Vec<_> = command.get_args().collect();
        assert_eq!(
            arguments,
            ["/P", "/UPDATE", "/R", r"/D=C:\Test App\呜呜工具箱"]
        );
        // An invalid executable cannot launch; the caller must keep the app open on this error.
        assert!(
            installer_command(&offer, &source, &root)
                .unwrap()
                .spawn()
                .is_err()
        );
        fs::remove_file(&source).unwrap();
        assert!(installer_command(&offer, &source, &root).is_err());
        release.installer = None;
        assert!(installer_command(&release, &source, &root).is_err());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[cfg(debug_assertions)]
    fn debug_cannot_launch_native_installer() {
        let release: Release = serde_json::from_value(json!({
            "schemaVersion": 2, "version": "9.0.0", "installer": "nsis", "notes": {}
        }))
        .unwrap();
        let error = launch_installer(&release, Path::new("missing-setup.exe")).unwrap_err();
        assert!(matches!(
            error
                .downcast_ref::<wuwa_protocol::HostError>()
                .unwrap()
                .code,
            wuwa_protocol::ErrorCode::NativeInstallDisabled
        ));
    }

    #[test]
    #[cfg(debug_assertions)]
    fn debug_ignores_downloaded_frontend() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let service = Frontend::load(&root, true).unwrap();
        let (path, release) = package(&root, "index.html", "9.0.0");
        service.install(&path, &release).unwrap();
        let local = Frontend::new(&root).unwrap();
        assert!(!local.uses_downloaded());
        assert_ne!(local.version(), "9.0.0");
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[cfg(debug_assertions)]
    fn debug_disables_both_update_checks() {
        for package in ["wwbox-ui", "wwbox-setup"] {
            let error = check(package, "0.1.0", "en").err().unwrap();
            assert!(matches!(
                check_error(&error),
                wuwa_protocol::UpdateCheck::UpdateNotConfigured
            ));
        }
    }

    #[test]
    fn update_checks_do_not_require_a_key() {
        let error = check("unknown", "0.1.0", "en").err().unwrap().to_string();
        assert_eq!(error, "unknown update package");
    }
}
