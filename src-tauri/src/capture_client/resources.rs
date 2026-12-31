use super::VERSION;
use crate::{net, retention, storage};
use anyhow::{Result, ensure};
use serde_json::json;
use std::{fs, os::windows::fs::MetadataExt, path::Path, sync::atomic::AtomicBool};

fn link_dir(src: &Path, dest: &Path) -> Result<()> {
    if fs::symlink_metadata(dest).is_ok() {
        ensure!(
            junction::exists(dest)?,
            "resource destination is occupied: {}",
            dest.display()
        );
        if src.is_dir() && fs::canonicalize(dest).ok() == fs::canonicalize(src).ok() {
            return Ok(());
        }
        fs::remove_dir(dest)?;
    }
    if src.is_dir() {
        junction::create(src, dest)?
    }
    Ok(())
}

// Only link complete resource packages. Mount manifests and other mutable state are private.
fn sync_assets(src: &Path, dest: &Path, cancel: &AtomicBool) -> Result<()> {
    net::check(cancel)?;
    let entries = fs::read_dir(src)?.collect::<std::io::Result<Vec<_>>>()?;
    // Package directories can be linked even across volumes or from a protected installation.
    // Never descend into an existing link to write the private manifest files.
    let info = fs::symlink_metadata(dest).ok();
    let linked = info
        .as_ref()
        .is_some_and(|m| m.file_attributes() & 0x400 != 0);
    let complete = !entries.is_empty()
        && entries.iter().all(|entry| {
            let file = entry.path();
            match file.extension().and_then(|v| v.to_str()) {
                Some("pak") => file.with_extension("sig").is_file(),
                Some("sig") => file.with_extension("pak").is_file(),
                _ => false,
            }
        });
    if complete && !linked && info.is_some() && fs::read_dir(dest)?.next().is_none() {
        fs::remove_dir(dest)?;
    }
    if complete && (linked || !dest.exists()) {
        return link_dir(src, dest);
    }
    if linked {
        fs::remove_dir(dest)?;
    }
    fs::create_dir_all(dest)?;
    for entry in entries {
        let file = entry.path();
        let target = dest.join(entry.file_name());
        let kind = entry.file_type()?;
        if kind.is_dir() {
            sync_assets(&file, &target, cancel)?;
        } else if kind.is_file()
            && matches!(
                file.extension().and_then(|v| v.to_str()),
                Some("txt" | "json")
            )
            && fs::read(&target).ok().as_deref() != Some(fs::read(&file)?.as_slice())
        {
            fs::copy(file, target)?;
        }
    }
    Ok(())
}

pub(super) fn sync(source: &Path, root: &Path, app_id: &str, cancel: &AtomicBool) -> Result<()> {
    net::check(cancel)?;
    let content = root.join("Client/Content");
    fs::create_dir_all(&content)?;
    let mut bundles = serde_json::Map::new();
    for name in ["Paks", "SD", "HD", "UHD"] {
        let src = source.join("Client/Content").join(name);
        link_dir(&src, &content.join(name))?;
        if name != "Paks" && src.is_dir() {
            bundles.insert(
                name.into(),
                json!({
                    "version": VERSION,
                    "state": "",
                    "resourcePacks": ["common", name.to_ascii_lowercase()]
                }),
            );
        }
    }
    storage::write(
        &root.join("launcherDownloadConfig.json"),
        &json!({"appId":app_id,"version":"","state":"","bundles":bundles}),
    )?;
    // Keep the selected tier's package state, not the launcher's inventory for a different build.
    let bridge = "Client/Saved/LauncherBridge/PackageState.json";
    let src = source.join(bridge);
    let dest = root.join(bridge);
    if src.is_file() {
        fs::create_dir_all(dest.parent().unwrap())?;
        fs::copy(src, dest)?;
    } else if dest.is_file() {
        fs::remove_file(dest)?;
    }

    let src = source.join("Client/Saved/Resources");
    let dest = root.join("Client/Saved/Resources");
    fs::create_dir_all(root.join("Client/Saved"))?;
    let marker = root.join("resource-source.json");
    let previous = storage::read(&marker).ok();
    if previous.as_ref() != Some(&json!(source)) {
        if fs::symlink_metadata(&dest).is_ok() {
            retention::remove(&dest)?
        }
        storage::write(&marker, &json!(source))?;
    }
    for name in [VERSION, "Video"] {
        if src.join(name).is_dir() {
            sync_assets(&src.join(name), &dest.join(name), cancel)?;
        }
    }
    Ok(())
}
