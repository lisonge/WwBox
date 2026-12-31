use super::manifest;
use crate::{net, retention, storage};
use anyhow::{Context, Result, ensure};
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};
use wuwa_protocol::{SdkPhase, SdkStatus};

pub(super) fn version(files: &[manifest::File]) -> Result<String> {
    Ok(format!("{:X}", Sha256::digest(serde_json::to_vec(files)?)))
}

// Old auxiliary packages stored only a digest of the sorted SDK manifest.
fn collect_names(root: &Path, dir: &str, names: &mut Vec<String>) -> Result<()> {
    for entry in fs::read_dir(root.join(dir))? {
        let entry = entry?;
        let name = format!("{dir}/{}", entry.file_name().to_string_lossy());
        if entry.file_type()?.is_file() {
            names.push(name);
        } else if plain_directory(&entry.path()) {
            collect_names(root, &name, names)?;
        }
    }
    Ok(())
}

fn verified_files(
    root: &Path,
    mut names: Vec<String>,
    expected: &str,
) -> Result<Vec<manifest::File>> {
    ensure!(!names.is_empty(), "empty local SDK");
    names.sort();
    let mut files = Vec::with_capacity(names.len());
    for dest in names {
        ensure!(
            dest.starts_with(&format!("{}/", manifest::SDK)),
            "invalid SDK path"
        );
        let path = net::relative(root, &dest)?;
        files.push(manifest::File {
            size: fs::metadata(&path)?.len(),
            md5: manifest::hash(&path)?,
            dest,
        });
    }
    if version(&files)? != expected {
        // Official manifests may encode MD5 strings in uppercase.
        for file in &mut files {
            file.md5.make_ascii_uppercase();
        }
        ensure!(version(&files)? == expected, "local SDK checksum mismatch");
    }
    Ok(files)
}

fn cached_files(data: &Path) -> Result<Vec<manifest::File>> {
    let cache = data.join("AuxiliarySdk");
    let marker = storage::read(&cache.join("ready.json"))?;
    let expected = marker["version"].as_str().context("missing SDK version")?;
    let root = cache.join("files");
    let names = if let Some(files) = marker.get("files") {
        serde_json::from_value(files.clone())?
    } else {
        let mut names = Vec::new();
        collect_names(&root, manifest::SDK, &mut names)?;
        names
    };
    verified_files(&root, names, expected)
}

pub(super) fn local_files(data: &Path, game: &Path) -> Option<Vec<manifest::File>> {
    if let Ok(files) = cached_files(data) {
        return Some(files);
    }
    let root = manifest::installation(game.parent()?, data).join("game");
    let marker = fs::read_to_string(root.join("ready.json")).ok()?;
    let (_, expected) = marker.rsplit_once("|sdk:")?;
    let names = serde_json::from_slice(&fs::read(root.join("sdk-files.json")).ok()?).ok()?;
    verified_files(&root, names, expected).ok()
}

pub fn check(data: &Path, game: &Path, check_updates: bool) -> Result<SdkStatus> {
    if !check_updates && let Some(files) = local_files(data, game) {
        return Ok(SdkStatus {
            installed: Some(true),
            installed_version: Some(version(&files)?[..12].to_owned()),
            ..SdkStatus::progress(SdkPhase::Ready, 0, 0)
        });
    }
    Ok(Package::inspect(data)?.status())
}

pub struct Package {
    root: PathBuf,
    base: reqwest::Url,
    files: Vec<manifest::File>,
    version: String,
}

impl Package {
    pub fn inspect(data: &Path) -> Result<Self> {
        let (base, files) = manifest::official_files()?;
        let mut files: Vec<_> = files
            .into_iter()
            .filter(|f| f.dest.starts_with(&format!("{}/", manifest::SDK)))
            .collect();
        ensure!(!files.is_empty(), "empty official SDK");
        files.sort_by(|a, b| a.dest.cmp(&b.dest));
        let version = version(&files)?;
        let root = data.join("AuxiliarySdk");
        for file in &files {
            net::relative(&root, &file.dest)?;
        }
        Ok(Self {
            root,
            base,
            files,
            version,
        })
    }

    pub fn status(&self) -> SdkStatus {
        let installed = storage::read(&self.root.join("ready.json")).ok();
        let current = installed.as_ref().and_then(|v| v["version"].as_str());
        let mut ready = current == Some(self.version.as_str());
        let mut total = 0;
        for file in &self.files {
            let installed = manifest::matches(&self.root.join("files").join(&file.dest), file);
            ready &= installed;
            if !installed && !manifest::matches(&self.root.join("staging").join(&file.dest), file) {
                total += file.size;
            }
        }
        SdkStatus {
            installed: Some(
                self.root.exists()
                    || self
                        .root
                        .parent()
                        .is_some_and(|data| data.join("WeGame").exists()),
            ),
            installed_version: current.map(|v| v.chars().take(12).collect()),
            available_version: Some(self.version[..12].to_owned()),
            ..SdkStatus::progress(
                if ready {
                    SdkPhase::Ready
                } else if current.is_some() {
                    SdkPhase::Outdated
                } else {
                    SdkPhase::Missing
                },
                0,
                total,
            )
        }
    }

    pub fn prepare(&self, cancel: &AtomicBool, progress: impl Fn(SdkStatus)) -> Result<()> {
        let total = self.status().total as u64;
        let mut received = 0;
        for file in &self.files {
            net::check(cancel)?;
            let installed = net::relative(&self.root.join("files"), &file.dest)?;
            let staged = net::relative(&self.root.join("staging"), &file.dest)?;
            if manifest::matches(&installed, file) || manifest::matches(&staged, file) {
                continue;
            }
            let partial = staged.with_extension("download");
            net::download(
                self.base.join(&file.dest)?.as_str(),
                &partial,
                file.size,
                cancel,
                |n| {
                    progress(SdkStatus::progress(
                        SdkPhase::Downloading,
                        received + n,
                        total,
                    ));
                },
            )?;
            ensure!(
                manifest::matches(&partial, file),
                "official SDK checksum mismatch"
            );
            if staged.exists() {
                fs::remove_file(&staged)?;
            }
            fs::rename(partial, staged)?;
            received += file.size;
        }
        net::check(cancel)?;
        progress(SdkStatus::progress(SdkPhase::Preparing, received, total));
        for file in &self.files {
            let target = net::relative(&self.root.join("files"), &file.dest)?;
            if !manifest::matches(&target, file) {
                fs::create_dir_all(target.parent().unwrap())?;
                fs::copy(
                    net::relative(&self.root.join("staging"), &file.dest)?,
                    target,
                )?;
            }
        }
        storage::write(
            &self.root.join("ready.json"),
            &json!({"version":self.version,"files":self.files.iter().map(|f| &f.dest).collect::<Vec<_>>()}),
        )?;
        let staging = self.root.join("staging");
        if staging.exists() {
            retention::remove(&staging)?;
        }
        progress(self.status());
        Ok(())
    }
}

pub fn has_files(data: &Path) -> Result<bool> {
    if contains_files(&data.join("AuxiliarySdk"))? {
        return Ok(true);
    }
    let installations = data.join("WeGame");
    if !plain_directory(&installations) {
        return Ok(false);
    }
    for entry in fs::read_dir(installations)? {
        let installation = entry?.path();
        if !plain_directory(&installation) {
            continue;
        }
        for child in fs::read_dir(installation)? {
            let child = child?.path();
            if !plain_directory(&child) {
                continue;
            }
            if child.file_name().is_some_and(|v| v == "staging") {
                for stage in fs::read_dir(child)? {
                    if contains_files(&stage?.path().join(manifest::SDK))? {
                        return Ok(true);
                    }
                }
            } else if contains_files(&child.join(manifest::SDK))? {
                return Ok(true);
            }
        }
    }
    Ok(false)
}

fn contains_files(path: &Path) -> Result<bool> {
    if !plain_directory(path) {
        return Ok(false);
    }
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        if entry.file_type()?.is_file() || contains_files(&entry.path())? {
            return Ok(true);
        }
    }
    Ok(false)
}

// Prepared game trees contain resource junctions: only remove SDK subtrees and readiness markers.
pub fn delete(data: &Path) -> Result<()> {
    wuwa_rust_probe::game::ensure_not_running().context("wegameGameRunning")?;
    delete_files(data)
}

fn delete_files(data: &Path) -> Result<()> {
    let cache = data.join("AuxiliarySdk");
    if cache.exists() {
        retention::remove(&cache)?;
    }
    let installations = data.join("WeGame");
    if plain_directory(&installations) {
        for entry in fs::read_dir(installations)? {
            let installation = entry?.path();
            if !plain_directory(&installation) {
                continue;
            }
            for child in fs::read_dir(&installation)? {
                let child = child?.path();
                if !plain_directory(&child) {
                    continue;
                }
                if child.file_name().is_some_and(|v| v == "staging") {
                    for stage in fs::read_dir(child)? {
                        remove_prepared_sdk(&stage?.path())?;
                    }
                } else {
                    remove_prepared_sdk(&child)?;
                }
            }
        }
    }
    Ok(())
}

fn remove_prepared_sdk(root: &Path) -> Result<()> {
    let mut sdk = root.to_path_buf();
    if !plain_directory(root) {
        return Ok(());
    }
    for part in manifest::SDK.split('/') {
        sdk.push(part);
        if sdk.exists() && !plain_directory(&sdk) {
            return Ok(());
        }
    }
    if sdk.exists() {
        retention::remove(&sdk)?;
    }
    for name in ["ready.json", "sdk-files.json"] {
        let marker = root.join(name);
        if marker.is_file() {
            fs::remove_file(marker)?;
        }
    }
    Ok(())
}

fn plain_directory(path: &Path) -> bool {
    use std::os::windows::fs::MetadataExt;
    fs::symlink_metadata(path).is_ok_and(|m| m.is_dir() && m.file_attributes() & 0x400 == 0)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn local_detection_finds_partial_and_legacy_sdk_but_not_empty_game_trees() {
        let root = std::env::temp_dir().join(format!("wwbox-sdk-local-{}", uuid::Uuid::new_v4()));
        let legacy = root.join("WeGame/install/game");
        fs::create_dir_all(&legacy).unwrap();
        fs::write(legacy.join("login.ini"), "keep").unwrap();
        assert!(!has_files(&root).unwrap());
        let partial = root.join("AuxiliarySdk/staging/partial.download");
        fs::create_dir_all(partial.parent().unwrap()).unwrap();
        fs::write(&partial, "partial").unwrap();
        assert!(has_files(&root).unwrap());
        fs::remove_file(partial).unwrap();
        assert!(!has_files(&root).unwrap());
        fs::create_dir_all(legacy.join(manifest::SDK)).unwrap();
        fs::write(legacy.join(manifest::SDK).join("sdk.dll"), "sdk").unwrap();
        assert!(has_files(&root).unwrap());
        delete_files(&root).unwrap();
        assert!(!has_files(&root).unwrap());
        assert!(legacy.join("login.ini").exists());
        retention::remove(&root).unwrap();
    }

    #[test]
    fn staged_download_installs_and_detects_changed_resources() {
        let data = std::env::temp_dir().join(format!(
            "wwbox-sdk-cache-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let root = data.join("AuxiliarySdk");
        let file = manifest::File {
            dest: format!("{}/sdk.dll", manifest::SDK),
            size: 3,
            md5: format!("{:x}", md5::Md5::digest(b"sdk")),
        };
        let staged = root.join("staging").join(&file.dest);
        fs::create_dir_all(staged.parent().unwrap()).unwrap();
        fs::write(&staged, b"sdk").unwrap();
        let version = version(std::slice::from_ref(&file)).unwrap();
        let package = Package {
            root: root.clone(),
            base: reqwest::Url::parse("https://example.invalid/").unwrap(),
            files: vec![file],
            version: version.clone(),
        };
        assert_eq!(package.status().total, 0.0);
        package.prepare(&AtomicBool::new(false), |_| {}).unwrap();
        assert_eq!(package.status().status, SdkPhase::Ready);
        assert!(!root.join("staging").exists());
        let game = Path::new("Wuthering Waves.exe");
        let local = check(&data, game, false).unwrap();
        assert_eq!(local.status, SdkPhase::Ready);
        assert_eq!(local.installed_version.as_deref(), Some(&version[..12]));
        assert!(local.available_version.is_none());
        // Existing installations have no file list until their next update.
        storage::write(&root.join("ready.json"), &json!({"version":version})).unwrap();
        assert!(local_files(&data, game).is_some());
        fs::write(root.join("files").join(&package.files[0].dest), b"bad").unwrap();
        assert!(local_files(&data, game).is_none());
        assert_eq!(package.status().status, SdkPhase::Outdated);
        assert_eq!(package.status().total, 3.0);
        retention::remove(&data).unwrap();
    }

    #[test]
    fn deletion_preserves_game_resources_and_login() {
        let root = std::env::temp_dir().join(format!(
            "wwbox-sdk-delete-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let data = root.join("data");
        let game = data.join("WeGame/install/game");
        let original = root.join("original");
        fs::create_dir_all(&original).unwrap();
        fs::write(original.join("resource.pak"), "keep").unwrap();
        fs::create_dir_all(game.join(manifest::SDK)).unwrap();
        fs::write(game.join(manifest::SDK).join("sdk.dll"), "remove").unwrap();
        fs::write(game.join("login.ini"), "keep").unwrap();
        fs::write(game.join("ready.json"), "remove").unwrap();
        fs::create_dir_all(data.join("AuxiliarySdk")).unwrap();
        fs::write(data.join("archives.json"), "keep").unwrap();
        junction::create(&original, game.join("Client/Content")).unwrap();
        delete_files(&data).unwrap();
        assert!(!data.join("AuxiliarySdk").exists());
        assert!(!game.join(manifest::SDK).exists());
        assert!(!game.join("ready.json").exists());
        assert_eq!(
            fs::read_to_string(original.join("resource.pak")).unwrap(),
            "keep"
        );
        assert!(game.join("login.ini").exists());
        assert!(data.join("archives.json").exists());
        retention::remove(&root).unwrap();
    }
}
