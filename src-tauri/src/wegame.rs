use crate::{net, storage};
use anyhow::{Context, Result, ensure};
use md5::Md5;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};
use wuwa_protocol::{CollectionStage, SdkPhase, SdkStatus};

pub(crate) const SDK: &str = "Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland";
const INDEX: &str = "https://prod-cn-alicdn-gamestarter.kurogame.com/launcher/game/10003_oLNgHF1CESo51DGHN2odtp40e3oI1HfZ/G152/official/index.json";
#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct File {
    pub(crate) dest: String,
    pub(crate) size: u64,
    pub(crate) md5: String,
}
pub struct Plan {
    source: PathBuf,
    root: PathBuf,
    staging: PathBuf,
    signature: String,
    game_signature: String,
    base: Option<reqwest::Url>,
    sdk: Vec<File>,
    reusable: Vec<Option<PathBuf>>,
    ready: bool,
    previous: Option<PathBuf>,
}
pub fn is_wegame(game: &Path) -> bool {
    game.parent()
        .and_then(|p| storage::read(&p.join("rail_files/rail_game_identify.json")).ok())
        .is_some_and(|v| v["game_id"] == "2002137" || v["game_id"] == 2002137)
}
pub(crate) fn hash(path: &Path) -> Result<String> {
    let mut input = fs::File::open(path)?;
    let mut hash = Md5::new();
    let mut buffer = [0u8; 128 * 1024];
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
pub(crate) fn matches(path: &Path, file: &File) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == file.size)
        && hash(path).is_ok_and(|h| h.eq_ignore_ascii_case(&file.md5))
}
fn game_signature(source: &Path) -> Result<String> {
    [
        "Wuthering Waves.exe",
        "Client/Binaries/Win64/Client-Win64-Shipping.exe",
        "Client/Binaries/Win64/coreclr.dll",
        "rail_files/rail_game_build_info.dat",
    ]
    .iter()
    .map(|p| {
        let info = fs::metadata(source.join(p))?;
        ensure!(info.is_file(), "missing game file: {p}");
        Ok(format!(
            "{p}:{}:{}",
            info.len(),
            info.last_write_time() + 504911232000000000
        ))
    })
    .collect::<Result<Vec<_>>>()
    .map(|p| p.join("|"))
}
pub(crate) fn installation(source: &Path, data: &Path) -> PathBuf {
    let key = format!(
        "{:X}",
        Sha256::digest(source.to_string_lossy().to_uppercase().as_bytes())
    );
    data.join("WeGame").join(&key[..16])
}

pub fn inspect(game: &Path, data: &Path, cancel: &AtomicBool) -> Result<Plan> {
    net::check(cancel)?;
    let source = game.parent().context("game directory")?.to_owned();
    if let Some(files) = crate::auxiliary_sdk::local_files(data, game) {
        return plan(source, data, None, files, cancel);
    }
    let (base, files) = official_files()?;
    plan(source, data, Some(base), files, cancel)
}
pub(crate) fn official_files() -> Result<(reqwest::Url, Vec<File>)> {
    let index: Value = serde_json::from_slice(
        &net::bytes(INDEX, 8 * 1024 * 1024).context("fetch official index")?,
    )
    .context("parse official index")?;
    let cdn = reqwest::Url::parse(
        index["cdnList"][0]["url"]
            .as_str()
            .context("official CDN")?,
    )?;
    let pack = &index["resourcePacks"]["common"];
    let bytes = net::bytes(
        cdn.join(pack["indexFile"].as_str().context("official manifest")?)?
            .as_str(),
        32 * 1024 * 1024,
    )
    .context("fetch official resource manifest")?;
    ensure!(
        format!("{:x}", Md5::digest(&bytes))
            .eq_ignore_ascii_case(pack["indexFileMd5"].as_str().context("official checksum")?),
        "official manifest checksum mismatch"
    );
    let manifest: Value =
        serde_json::from_slice(&bytes).context("parse official resource manifest")?;
    let files: Vec<File> = serde_json::from_value(manifest["resource"].clone())
        .context("parse official resource entries")?;
    Ok((
        cdn.join(pack["baseUrl"].as_str().context("official base URL")?)?,
        files,
    ))
}

fn plan(
    source: PathBuf,
    data: &Path,
    base: Option<reqwest::Url>,
    files: Vec<File>,
    cancel: &AtomicBool,
) -> Result<Plan> {
    net::check(cancel)?;
    let mut sdk: Vec<_> = files
        .into_iter()
        .filter(|f| f.dest.starts_with(&format!("{SDK}/")))
        .collect();
    for file in &sdk {
        net::relative(&source, &file.dest)?;
    }
    sdk.sort_by(|a, b| a.dest.cmp(&b.dest));
    ensure!(!sdk.is_empty(), "empty official SDK");
    let game_signature = game_signature(&source)?;
    let signature = format!(
        "{game_signature}|sdk:{}",
        crate::auxiliary_sdk::version(&sdk)?
    );
    let installation = installation(&source, data);
    let root = installation.join("game");
    let previous = fs::read_dir(&installation).ok().and_then(|entries| {
        entries
            .flatten()
            .filter(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                name.len() == 16
                    && name.bytes().all(|b| b.is_ascii_hexdigit())
                    && entry
                        .metadata()
                        .is_ok_and(|m| m.is_dir() && m.file_attributes() & 0x400 == 0)
                    && entry.path().join("ready.json").is_file()
            })
            .max_by_key(|entry| entry.metadata().and_then(|m| m.modified()).ok())
            .map(|entry| entry.path())
    });
    let staging = installation
        .join("staging")
        .join(&format!("{:X}", Sha256::digest(signature.as_bytes()))[..16]);
    let ready = fs::read_to_string(root.join("ready.json")).is_ok_and(|s| s == signature)
        && root.join("Wuthering Waves.exe").is_file()
        && root
            .join("Client/Binaries/Win64/Client-Win64-Shipping.exe")
            .is_file()
        && sdk.iter().all(|f| matches(&root.join(&f.dest), f));
    let mut reusable = Vec::new();
    for file in sdk.iter().filter(|_| !ready) {
        net::check(cancel)?;
        reusable.push(
            [
                Some(&staging),
                Some(&root),
                Some(&source),
                Some(&data.join("AuxiliarySdk").join("files")),
                previous.as_ref(),
            ]
            .into_iter()
            .flatten()
            .map(|p| p.join(&file.dest))
            .find(|p| matches(p, file)),
        );
    }
    Ok(Plan {
        source,
        root,
        staging,
        signature,
        game_signature,
        base,
        sdk,
        reusable,
        ready,
        previous,
    })
}
impl Plan {
    pub fn status(&self) -> SdkStatus {
        let total: u64 = self
            .sdk
            .iter()
            .zip(&self.reusable)
            .filter(|(_, p)| p.is_none())
            .map(|(f, _)| f.size)
            .sum();
        SdkStatus::progress(
            if self.ready {
                SdkPhase::Ready
            } else if self.root.join("ready.json").exists() {
                SdkPhase::Outdated
            } else {
                SdkPhase::Missing
            },
            0,
            if self.ready { 0 } else { total },
        )
    }
    pub fn prepare(
        self,
        cancel: &AtomicBool,
        progress: impl Fn(CollectionStage, SdkStatus),
    ) -> Result<PathBuf> {
        wuwa_rust_probe::game::ensure_not_running().context("wegameGameRunning")?;
        if self.ready {
            sync_launch_files(&self.source, &self.root)?;
            link_resources(&self.source, &self.root)?;
            return Ok(self.root.join("Wuthering Waves.exe"));
        }
        let total = self.status().total as u64;
        let mut received = 0;
        for (file, reuse) in self.sdk.iter().zip(&self.reusable) {
            net::check(cancel)?;
            let destination = net::relative(&self.staging, &file.dest)?;
            fs::create_dir_all(destination.parent().unwrap())?;
            if let Some(existing) = reuse {
                if *existing != destination {
                    fs::copy(existing, &destination)?;
                }
            } else {
                let partial = destination.with_extension("download");
                let result = net::download(
                    self.base
                        .as_ref()
                        .context("missing cached SDK file")?
                        .join(&file.dest)?
                        .as_str(),
                    &partial,
                    file.size,
                    cancel,
                    |n| {
                        progress(
                            CollectionStage::WeGameDownloading,
                            SdkStatus::progress(SdkPhase::Downloading, received + n, total),
                        )
                    },
                );
                if let Err(error) = result {
                    let _ = fs::remove_file(&partial);
                    return Err(error);
                }
                ensure!(matches(&partial, file), "official SDK checksum mismatch");
                fs::rename(partial, &destination)?;
                received += file.size;
            }
        }
        progress(
            CollectionStage::WeGameLinking,
            SdkStatus::progress(SdkPhase::Preparing, received, total),
        );
        net::check(cancel)?;
        ensure!(
            game_signature(&self.source)? == self.game_signature,
            "game changed during SDK preparation"
        );
        if !self.root.exists()
            && let Some(previous) = &self.previous
        {
            fs::rename(previous, &self.root)?;
        }
        fs::create_dir_all(&self.root)?;
        let marker = self.root.join("ready.json");
        let refresh = !self.root.join("Wuthering Waves.exe").is_file()
            || !self
                .root
                .join("Client/Binaries/Win64/Client-Win64-Shipping.exe")
                .is_file()
            || !fs::read_to_string(&marker)
                .is_ok_and(|s| s.starts_with(&format!("{}|sdk:", self.game_signature)));
        if marker.exists() {
            fs::remove_file(&marker)?;
        }
        if refresh {
            copy_tree(&self.source, &self.root, "Engine", false, cancel)?;
            copy_tree(&self.source, &self.root, "Client", true, cancel)?;
            fs::copy(
                self.source.join("Wuthering Waves.exe"),
                self.root.join("Wuthering Waves.exe"),
            )?;
        }
        let installed = self.root.join("sdk-files.json");
        let old: Vec<String> = storage::read(&installed)
            .ok()
            .and_then(|v| serde_json::from_value(v).ok())
            .unwrap_or_default();
        let new: Vec<_> = self.sdk.iter().map(|f| f.dest.clone()).collect();
        for file in &self.sdk {
            net::check(cancel)?;
            let target = net::relative(&self.root, &file.dest)?;
            fs::create_dir_all(target.parent().unwrap())?;
            fs::copy(net::relative(&self.staging, &file.dest)?, target)?;
        }
        for name in old {
            if name.starts_with(&format!("{SDK}/")) && !new.contains(&name) {
                let target = net::relative(&self.root, &name)?;
                if target.is_file() {
                    fs::remove_file(target)?;
                }
            }
        }
        sync_launch_files(&self.source, &self.root)?;
        storage::write(&installed, &json!(new))?;
        link_resources(&self.source, &self.root)?;
        fs::write(marker, &self.signature)?;
        progress(
            CollectionStage::WeGameLinking,
            SdkStatus::progress(SdkPhase::Ready, received, total),
        );
        Ok(self.root.join("Wuthering Waves.exe"))
    }
}
fn sync_launch_files(source: &Path, root: &Path) -> Result<()> {
    for name in [
        "Client/Saved/LauncherBridge/PackageState.json",
        "LocalGameResources.json",
        "launcherDownloadConfig.json",
    ] {
        if source.join(name).is_file() {
            fs::create_dir_all(root.join(name).parent().unwrap())?;
            fs::copy(source.join(name), root.join(name))?;
        }
    }
    Ok(())
}
fn copy_tree(
    source: &Path,
    root: &Path,
    relative: &str,
    preserve: bool,
    cancel: &AtomicBool,
) -> Result<()> {
    if relative == "Client/Content"
        || relative == "Client/Saved/Resources"
        || relative.starts_with(SDK)
    {
        return Ok(());
    }
    net::check(cancel)?;
    let src = net::relative(source, relative)?;
    let target = net::relative(root, relative)?;
    let info = fs::symlink_metadata(&src)?;
    ensure!(
        info.file_attributes() & 0x400 == 0,
        "unexpected source link"
    );
    if info.is_dir() {
        fs::create_dir_all(&target)?;
        for entry in fs::read_dir(src)? {
            let entry = entry?;
            copy_tree(
                source,
                root,
                &format!("{relative}/{}", entry.file_name().to_string_lossy()),
                preserve && relative != "Client/Binaries",
                cancel,
            )?;
        }
    } else if !preserve || !target.exists() {
        fs::copy(src, target)?;
    }
    Ok(())
}
fn link_resources(source: &Path, root: &Path) -> Result<()> {
    for relative in ["Client/Content", "Client/Saved/Resources"] {
        let target = source.join(relative);
        let link = root.join(relative);
        fs::create_dir_all(&target)?;
        if link.exists() {
            ensure!(
                fs::canonicalize(&link)? == fs::canonicalize(&target)?,
                "resource link destination occupied"
            );
        } else {
            fs::create_dir_all(link.parent().unwrap())?;
            junction::create(target, link)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sdk_environment_preserves_login_and_shares_only_resources() {
        let temp = std::env::temp_dir().join(format!("wuwa-wegame-{}", uuid::Uuid::new_v4()));
        let source = temp.join("source");
        let data = temp.join("data");
        let write = |relative: &str, bytes: &[u8]| {
            let p = source.join(relative);
            fs::create_dir_all(p.parent().unwrap()).unwrap();
            fs::write(p, bytes).unwrap();
        };
        for (name, bytes) in [
            ("Wuthering Waves.exe", "bootstrap"),
            ("rail_files/rail_game_build_info.dat", "game-v1"),
            ("Client/Binaries/Win64/Client-Win64-Shipping.exe", "game"),
            ("Client/Binaries/Win64/coreclr.dll", "runtime"),
            ("Client/Saved/Config/settings.ini", "original"),
            ("Client/Content/content.pak", "content"),
            ("Client/Saved/Resources/update.pak", "update"),
            ("Engine/a.dll", "engine"),
        ] {
            write(name, bytes.as_bytes());
        }
        write(
            "rail_files/rail_game_identify.json",
            br#"{"game_id":2002137}"#,
        );
        write(&format!("{SDK}/sdk.dll"), b"official-v1");
        let files = || {
            [
                "Client/Binaries/Win64/Client-Win64-Shipping.exe".to_owned(),
                format!("{SDK}/sdk.dll"),
            ]
            .iter()
            .map(|dest| File {
                dest: dest.clone(),
                size: fs::metadata(source.join(dest)).unwrap().len(),
                md5: hash(&source.join(dest)).unwrap(),
            })
            .collect::<Vec<_>>()
        };
        let flag = AtomicBool::new(false);
        let base = Some(reqwest::Url::parse("https://example.invalid/").unwrap());
        assert!(is_wegame(&source.join("Wuthering Waves.exe")));
        let mut official = files();
        official[0].md5 = "0".repeat(32);
        official[0].size += 1;
        let first = plan(source.clone(), &data, base.clone(), official, &flag).unwrap();
        assert_eq!(first.status().total, 0.0);
        let prepared = first.prepare(&flag, |_, _| {}).unwrap();
        let root = prepared.parent().unwrap();
        assert_eq!(
            fs::canonicalize(root.join("Client/Content")).unwrap(),
            fs::canonicalize(source.join("Client/Content")).unwrap()
        );
        fs::write(root.join("Client/Saved/Config/settings.ini"), "local").unwrap();
        fs::write(root.join(format!("{SDK}/login.dat")), "login").unwrap();
        let game = source.join("Wuthering Waves.exe");
        let offline = inspect(&game, &data, &flag).unwrap();
        assert!(offline.base.is_none());
        assert_eq!(offline.status().status, SdkPhase::Ready);
        let shipping = "Client/Binaries/Win64/Client-Win64-Shipping.exe";
        write(shipping, b"new WeGame build");
        let refreshed = inspect(&game, &data, &flag).unwrap();
        assert!(refreshed.base.is_none());
        refreshed.prepare(&flag, |_, _| {}).unwrap();
        assert_eq!(fs::read(root.join(shipping)).unwrap(), b"new WeGame build");
        write(&format!("{SDK}/sdk.dll"), b"official-v2");
        let updated = plan(source.clone(), &data, base.clone(), files(), &flag).unwrap();
        assert_eq!(updated.status().status, SdkPhase::Outdated);
        updated.prepare(&flag, |_, _| {}).unwrap();
        assert_eq!(
            fs::read_to_string(root.join("Client/Saved/Config/settings.ini")).unwrap(),
            "local"
        );
        assert_eq!(
            fs::read_to_string(root.join(format!("{SDK}/login.dat"))).unwrap(),
            "login"
        );
        assert_eq!(
            fs::read_to_string(source.join("Client/Saved/Config/settings.ini")).unwrap(),
            "original"
        );
        fs::write(root.join(format!("{SDK}/sdk.dll")), b"corrupt-sdk").unwrap();
        assert!(crate::auxiliary_sdk::local_files(&data, &game).is_none());
        let stopped = AtomicBool::new(true);
        assert!(plan(source.clone(), &data, base, files(), &stopped).is_err());
        // Remove the generated junctions themselves before cleaning the test directory.
        junction::delete(root.join("Client/Content")).unwrap();
        junction::delete(root.join("Client/Saved/Resources")).unwrap();
        fs::remove_dir_all(temp).unwrap();
    }
}
