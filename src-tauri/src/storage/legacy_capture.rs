//! One-time cleanup of the retired 4.0.0 capture client. Never resolve a game
//! path from settings, a marker or a junction. All paths start at the host's data directory.
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{self, ErrorKind, Read},
    os::windows::fs::{FileTypeExt, MetadataExt, OpenOptionsExt},
    path::Path,
};
use windows_sys::Win32::Storage::FileSystem::{
    FILE_ATTRIBUTE_REPARSE_POINT, FILE_FLAG_BACKUP_SEMANTICS, FILE_FLAG_OPEN_REPARSE_POINT,
    FILE_READ_ATTRIBUTES, FILE_SHARE_READ, FILE_SHARE_WRITE,
};

const CONFIG: &str = "launcherDownloadConfig.json";
const SOURCE: &str = "resource-source.json";
const BUNDLES: [&str; 4] = ["Paks", "SD", "HD", "UHD"];

fn metadata(path: &Path) -> io::Result<Option<fs::Metadata>> {
    match fs::symlink_metadata(path) {
        Ok(info) => Ok(Some(info)),
        Err(e) if e.kind() == ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e),
    }
}

fn linked(info: &fs::Metadata) -> bool {
    info.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0
}

// Keep the parent open without delete sharing while visiting its children.
// OPEN_REPARSE_POINT opens the link itself, including broken junctions.
fn directory(path: &Path) -> io::Result<Option<File>> {
    let handle = File::options()
        .access_mode(FILE_READ_ATTRIBUTES)
        .share_mode(FILE_SHARE_READ | FILE_SHARE_WRITE)
        .custom_flags(FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    let info = handle.metadata()?;
    Ok((info.is_dir() && !linked(&info)).then_some(handle))
}

fn marker(path: &Path) -> io::Result<Option<Value>> {
    let Some(info) = metadata(path)? else {
        return Ok(None);
    };
    if linked(&info) || !info.is_file() || info.len() > 64 * 1024 {
        return Ok(None);
    }
    let file = File::options()
        .read(true)
        .custom_flags(FILE_FLAG_OPEN_REPARSE_POINT)
        .open(path)?;
    Ok(serde_json::from_reader(file.take(64 * 1024)).ok())
}

fn ready(value: &Value) -> bool {
    value["version"] == "4.0.0"
        && value["stamp"]
            .as_str()
            .is_some_and(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
}

// An actual installation can contain the same binaries. The old capture
// client only ever used links for these bundles, never physical directories.
fn linked_bundles_only(root: &Path) -> io::Result<bool> {
    let mut path = root.to_owned();
    let mut guards = Vec::new();
    for part in ["Client", "Content"] {
        path.push(part);
        if metadata(&path)?.is_none() {
            return Ok(true);
        }
        let Some(handle) = directory(&path)? else {
            return Ok(false);
        };
        guards.push(handle);
    }
    for name in BUNDLES {
        if metadata(&path.join(name))?.is_some_and(|info| !info.file_type().is_symlink_dir()) {
            return Ok(false);
        }
    }
    Ok(true)
}

fn remove_if_empty(path: &Path) -> io::Result<()> {
    match fs::remove_dir(path) {
        Err(e) if e.kind() == ErrorKind::DirectoryNotEmpty => Ok(()),
        result => result,
    }
}

fn package(name: &str) -> bool {
    matches!(
        name,
        "Launcher"
            | "Resource"
            | "Resource_SD"
            | "Resource_HD"
            | "Resource_UHD"
            | "Lang_zh"
            | "Lang_en"
            | "Lang_ja"
            | "Lang_ko"
    ) || name.strip_prefix("Option_Pack_").is_some_and(|id| {
        !id.is_empty() && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'_')
    })
}

enum Asset {
    Directory,
    Junction,
    PrivateFile,
}

// The old client mirrored selected resource manifests and linked package
// directories. Never treat the entire Saved/Resources tree as disposable.
fn asset(relative: &str) -> Option<Asset> {
    use Asset::*;
    let tail = relative.strip_prefix("Client/Saved/Resources/")?;
    let parts: Vec<_> = tail.split('/').collect();
    let version = |v: &str| semver::Version::parse(v).is_ok();
    let base = |v: &str| v == "Base" || version(v);
    match parts.as_slice() {
        ["4.0.0" | "Video"]
        | ["4.0.0", "Mount" | "ResManifest" | "RoleVoice"]
        | ["Video", "sd" | "hd" | "uhd"]
        | ["Video", "sd" | "hd" | "uhd", "Paks"] => Some(Directory),
        ["4.0.0", name] if package(name) => Some(Directory),
        ["4.0.0", "RoleVoice", name] if name.starts_with("role_lang_") => Some(Directory),
        ["Video", _, v] if version(v) => Some(Directory),
        ["4.0.0", name, v] if package(name) && base(v) => Some(Junction),
        ["4.0.0", "RoleVoice", _, v] if base(v) => Some(Junction),
        ["Video", _, "Paks", id]
            if id
                .split_once('_')
                .is_some_and(|(a, b)| a.parse::<u32>().is_ok() && b.parse::<u32>().is_ok()) =>
        {
            Some(Junction)
        }
        ["Video", _, v, "VideoManifest.json"] if version(v) => Some(PrivateFile),
        ["4.0.0", "Mount", file] => {
            let name = file.strip_prefix("Mount")?.strip_suffix(".txt")?;
            package(name).then_some(PrivateFile)
        }
        ["4.0.0", "ResManifest", file] => {
            let (name, v) = file
                .strip_prefix("Manifest")?
                .strip_suffix(".txt")?
                .rsplit_once('_')?;
            ((name == "Aggregated" || package(name)) && version(v)).then_some(PrivateFile)
        }
        _ => None,
    }
}

// Classify only paths below an identified channel. Win64 also contains
// account identifiers, databases and logs, so it cannot be deleted wholesale.
fn entry_kind(relative: &str, is_dir: bool) -> Option<Asset> {
    use Asset::*;
    if relative.starts_with("Client/Saved/Resources/") {
        return asset(relative);
    }
    let parts: Vec<_> = relative.split('/').collect();
    let extension = Path::new(relative)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    let ext = extension.as_str();
    let program = match parts.as_slice() {
        ["Wuthering Waves.exe" | "ClearThirdParty.exe"]
        | ["Client", "Saved", "LauncherBridge", "PackageState.json"] => return Some(PrivateFile),
        ["Client" | "Engine"]
        | ["Client", "Binaries" | "Content" | "Saved" | "Config"]
        | ["Client", "Binaries", "Win64"]
        | ["Client", "Binaries", "Win64", "ThirdParty"]
        | ["Client", "Saved", "LauncherBridge" | "Resources"]
        | ["Client", "Content", "Aki"]
        | ["Engine", "Content" | "Extras" | "Config" | "Binaries"]
        | ["Engine", "Content", "SlateDebug"] => return Some(Directory),
        ["Client", "Content", name] if BUNDLES.contains(name) => return Some(Junction),
        ["Client", "Content", "Aki", "Cursor", ..] => {
            ext == "png" || relative.ends_with("/CursorData")
        }
        ["Client" | "Engine", "Plugins", ..] => ext == "dll",
        ["Client" | "Engine", "Config", _] if !is_dir => {
            ext == "json" || relative == "Client/Config/uninstall.ini"
        }
        ["Client", "Config", "Kuro" | "SpatialData", ..] => ext == "json",
        ["Engine", "Content", "SlateDebug", "Fonts", ..] => matches!(ext, "ttf" | "tps"),
        ["Engine", "Extras", "Redist", ..] => ext == "exe",
        ["Client", "Binaries", "Win64", name] if !is_dir => {
            matches!(ext, "dll" | "exe") || *name == "GameBabyConfig64.dat"
        }
        ["Client", "Binaries", "Win64", "AntiCheatExpert", ..] => matches!(
            ext,
            "dll" | "exe" | "sys" | "sysa" | "sysa2" | "sys2" | "dat"
        ),
        ["Client", "Binaries", "Win64", "D3D12" | "Mono", ..] => ext == "dll",
        ["Engine", "Binaries", "Win64" | "ThirdParty", ..] => {
            matches!(ext, "dll" | "exe")
                || (relative.starts_with("Engine/Binaries/ThirdParty/CEF3/")
                    && matches!(ext, "bin" | "dat" | "pak"))
        }
        [
            "Client",
            "Binaries",
            "Win64",
            "ThirdParty",
            "KrPcSdk_Mainland",
            tail @ ..,
        ] => match tail {
            [] => return Some(Directory),
            ["KRSDKRes", ..] => matches!(
                ext,
                "dll"
                    | "exe"
                    | "bin"
                    | "dat"
                    | "bmp"
                    | "png"
                    | "ttf"
                    | "otf"
                    | "json"
                    | "pem"
                    | "pak"
            ),
            [name] if !is_dir => {
                matches!(ext, "dll" | "exe" | "ttf" | "otf") || *name == "Config.txt"
            }
            _ => return None,
        },
        _ => return None,
    };
    if is_dir {
        Some(Directory)
    } else {
        program.then_some(PrivateFile)
    }
}

// Descend one component at a time, keeping each ordinary parent open.
// A reparse point is a leaf even when its name matches a program directory.
fn clean_dir(path: &Path, prefix: &str) -> io::Result<bool> {
    let mut removed = false;
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else {
            continue;
        };
        let relative = format!("{prefix}{name}");
        let child = entry.path();
        let info = fs::symlink_metadata(&child)?;
        match entry_kind(&relative, info.is_dir()) {
            Some(Asset::Junction) if info.file_type().is_symlink_dir() => fs::remove_dir(&child)?,
            _ if linked(&info) => continue,
            Some(Asset::Directory) if info.is_dir() => {
                let Some(guard) = directory(&child)? else {
                    continue;
                };
                if !clean_dir(&child, &format!("{relative}/"))? {
                    continue;
                }
                drop(guard);
                remove_if_empty(&child)?;
            }
            // Shared binaries can be hard links. Only unlink the private name,
            // never change contents or permissions to force deletion.
            Some(Asset::PrivateFile) if info.is_file() => fs::remove_file(child)?,
            _ => continue,
        }
        removed = true;
    }
    Ok(removed)
}

fn clean_channel(env: &Path, channel: &str, ready_file: &str, app_id: &str) -> io::Result<bool> {
    let path = env.join(channel);
    let mark = env.join(ready_file);
    let installed = marker(&mark)?.as_ref().is_some_and(ready);
    if !installed && metadata(&mark)?.is_some() {
        return Ok(false);
    }
    if metadata(&path)?.is_none() {
        if installed {
            fs::remove_file(mark)?;
        }
        return Ok(installed);
    }
    let Some(guard) = directory(&path)? else {
        return Ok(false);
    };
    // Preparation wrote both private configuration files before downloading
    // the client, and wrote the readiness stamp only after installation.
    let config = marker(&path.join(CONFIG))?.is_some_and(|v| {
        v["appId"] == app_id && v["version"] == "" && v["state"] == "" && v["bundles"].is_object()
    });
    let source =
        marker(&path.join(SOURCE))?.is_some_and(|v| v.as_str().is_some_and(|s| !s.is_empty()));
    // A stale readiness stamp must not override conflicting channel metadata.
    if (!config && metadata(&path.join(CONFIG))?.is_some())
        || (!source && metadata(&path.join(SOURCE))?.is_some())
        || !(installed || config && source)
        || !linked_bundles_only(&path)?
    {
        return Ok(false);
    }
    clean_dir(&path, "")?;
    let partial = env.join("file.partial");
    if metadata(&partial)?.is_some_and(|m| m.is_file() && !linked(&m)) {
        fs::remove_file(partial)?;
    }
    if source {
        fs::remove_file(path.join(SOURCE))?;
    }
    if config {
        fs::remove_file(path.join(CONFIG))?;
    }
    drop(guard);
    remove_if_empty(&path)?;
    // Commit last: in-use files leave the marker available for a later startup.
    if installed {
        fs::remove_file(mark)?;
    }
    Ok(true)
}

fn clean(data: &Path) -> io::Result<()> {
    let Some(_data) = directory(data)? else {
        return Ok(());
    };
    let env = data.join("CaptureEnvironment");
    if metadata(&env)?.is_none() {
        return Ok(());
    }
    let Some(guard) = directory(&env)? else {
        return Ok(());
    };
    let mainland = clean_channel(&env, "game", "ready.json", "10003");
    let bilibili = clean_channel(&env, "bilibili", "bilibili-ready.json", "10004");
    let (mainland, bilibili) = (mainland?, bilibili?);
    if mainland || bilibili {
        drop(guard);
        remove_if_empty(&env)?;
    }
    Ok(())
}

pub fn cleanup(data: &Path) {
    if let Err(error) = clean(data) {
        tracing::warn!("Legacy capture cleanup incomplete, will retry on next startup: {error}");
    }
}

#[cfg(test)]
mod tests;
