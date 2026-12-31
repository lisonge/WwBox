use crate::{
    launcher::{BILIBILI_RES, MAINLAND_SDK},
    net, retention,
};
use anyhow::{Result, ensure};
use std::{fs, path::Path, sync::atomic::AtomicBool};

pub(super) fn available(root: &Path) -> bool {
    let sdk = root.join(MAINLAND_SDK);
    sdk.join("KRSDK.dll").is_file()
        && sdk.join("KRSDKRes/KRSDKConfig.json").is_file()
        && sdk.join(BILIBILI_RES).is_dir()
}

pub(super) fn installed_size(root: &Path) -> Result<u64> {
    let sdk = root.join(MAINLAND_SDK);
    if sdk.is_dir() {
        Ok(retention::size(&sdk)?)
    } else {
        Ok(0)
    }
}

// Keep a private copy so the SDK can update its own configuration without changing the game.
fn copy_dir(source: &Path, target: &Path, cancel: &AtomicBool) -> Result<()> {
    fs::create_dir_all(target)?;
    for entry in fs::read_dir(source)? {
        net::check(cancel)?;
        let entry = entry?;
        let dest = target.join(entry.file_name());
        let info = entry.metadata()?;
        if info.is_dir() {
            copy_dir(&entry.path(), &dest, cancel)?;
        } else if info.is_file() {
            let modified = info.modified()?;
            if !fs::metadata(&dest)
                .is_ok_and(|m| m.len() == info.len() && m.modified().ok() == Some(modified))
            {
                fs::copy(entry.path(), dest)?;
            }
        }
    }
    Ok(())
}

pub(super) fn sync(base: &Path, root: &Path, cancel: &AtomicBool) -> Result<()> {
    ensure!(available(base), "Bilibili login components missing");
    copy_dir(&base.join(MAINLAND_SDK), &root.join(MAINLAND_SDK), cancel)
}
