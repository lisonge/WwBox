//! Read and clean the old login caches without following game resource junctions.
pub(super) use crate::launcher::MAINLAND_SDK as SDK;
use crate::retention;
use anyhow::Result;
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(super) fn roots(data: &Path) -> Vec<PathBuf> {
    let mut roots = vec![
        data.join("AuxiliarySdk/files"),
        data.join("AuxiliarySdk/staging"),
    ];
    for entry in fs::read_dir(data.join("WeGame"))
        .into_iter()
        .flatten()
        .flatten()
    {
        for child in fs::read_dir(entry.path()).into_iter().flatten().flatten() {
            if child.file_name() == "staging" {
                roots.extend(
                    fs::read_dir(child.path())
                        .into_iter()
                        .flatten()
                        .flatten()
                        .map(|e| e.path()),
                );
            } else {
                roots.push(child.path());
            }
        }
    }
    roots.retain(|p| p.join(SDK).is_dir());
    roots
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
                    if contains_files(&stage?.path().join(SDK))? {
                        return Ok(true);
                    }
                }
            } else if contains_files(&child.join(SDK))? {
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
pub(super) fn delete_files(data: &Path) -> Result<()> {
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
    for part in SDK.split('/') {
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
        fs::create_dir_all(legacy.join(SDK)).unwrap();
        fs::write(legacy.join(SDK).join("sdk.dll"), "sdk").unwrap();
        assert!(has_files(&root).unwrap());
        delete_files(&root).unwrap();
        assert!(!has_files(&root).unwrap());
        assert!(legacy.join("login.ini").exists());
        retention::remove(&root).unwrap();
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
        fs::create_dir_all(game.join(SDK)).unwrap();
        fs::write(game.join(SDK).join("sdk.dll"), "remove").unwrap();
        fs::write(game.join("login.ini"), "keep").unwrap();
        fs::write(game.join("ready.json"), "remove").unwrap();
        fs::create_dir_all(data.join("AuxiliarySdk")).unwrap();
        fs::write(data.join("archives.json"), "keep").unwrap();
        junction::create(&original, game.join("Client/Content")).unwrap();
        delete_files(&data).unwrap();
        assert!(!data.join("AuxiliarySdk").exists());
        assert!(!game.join(SDK).exists());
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
