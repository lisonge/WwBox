use crate::{launcher, storage, updates::Native};
use semver::Version;
use serde_json::{Value, json};
use std::{fs, os::windows::ffi::OsStrExt, path::Path, ptr::null_mut};
use windows_sys::Win32::{
    Storage::FileSystem::{
        GetFileVersionInfoSizeW, GetFileVersionInfoW, VS_FIXEDFILEINFO, VerQueryValueW,
    },
    System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX},
};
use winreg::{RegKey, enums::HKEY_LOCAL_MACHINE};
use wuwa_protocol::{HostInfo, ResourceTier};
use wuwa_rust_probe::{game, token};

pub(super) fn snapshot(
    host: &HostInfo,
    native: &Native,
    game: &Path,
    quality: Option<ResourceTier>,
) -> Value {
    json!({
        "recordedAt": chrono::Local::now().to_rfc3339(),
        "source": if quality.is_some() { "capture" } else { "export" },
        "runningPrograms": launcher::running_programs().ok(),
        "nativeUpdate": native.diagnostics(),
        "host": {
            "nativeVersion": host.native_version,
            "frontendVersion": host.frontend_version,
            "protocolMajor": host.protocol_major,
            "buildProfile": if cfg!(debug_assertions) { "debug" } else { "release" },
            "commit": option_env!("GITHUB_SHA"),
            "architecture": std::env::consts::ARCH,
            "tauriVersion": tauri::VERSION,
            "webview2Version": tauri::webview_version().ok(),
            "systemLanguage": host.system_language,
            "processToken": token::token_status().ok(),
        },
        "windows": windows(),
        "hardware": hardware(),
        "game": game_info(game, quality),
    })
}

fn windows() -> Option<Value> {
    let key = RegKey::predef(HKEY_LOCAL_MACHINE)
        .open_subkey(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion")
        .ok()?;
    let number = |name: &str| key.get_value::<u32, _>(name).ok();
    let text = |name: &str| key.get_value::<String, _>(name).ok();
    Some(json!({
        "major": number("CurrentMajorVersionNumber"),
        "minor": number("CurrentMinorVersionNumber"),
        "build": text("CurrentBuildNumber"),
        "revision": number("UBR"),
        "displayVersion": text("DisplayVersion"),
        "edition": text("EditionID"),
    }))
}

fn hardware() -> Value {
    let machine = RegKey::predef(HKEY_LOCAL_MACHINE);
    let cpu = machine
        .open_subkey(r"HARDWARE\DESCRIPTION\System\CentralProcessor\0")
        .and_then(|key| key.get_value::<String, _>("ProcessorNameString"))
        .ok();
    let mut memory = MEMORYSTATUSEX {
        dwLength: size_of::<MEMORYSTATUSEX>() as u32,
        ..Default::default()
    };
    let ram = (unsafe { GlobalMemoryStatusEx(&mut memory) } != 0)
        .then_some(memory.ullTotalPhys / 1024 / 1024);
    let drivers = machine
        .open_subkey(
            r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}",
        )
        .ok()
        .map(|class| {
            class
                .enum_keys()
                .flatten()
                .filter(|name| name.parse::<u32>().is_ok())
                .filter_map(|name| {
                    let driver = class.open_subkey(name).ok()?;
                    let name = driver.get_value::<String, _>("DriverDesc").ok()?;
                    let version = driver.get_value::<String, _>("DriverVersion").ok();
                    Some(json!({"name": name, "version": version}))
                })
                .collect::<Vec<_>>()
        });
    json!({"cpu": cpu, "physicalMemoryMiB": ram, "displayDrivers": drivers})
}

fn file_versions(path: &Path) -> Option<Value> {
    let path: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    let size = unsafe { GetFileVersionInfoSizeW(path.as_ptr(), null_mut()) };
    if size == 0 {
        return None;
    }
    let mut data = vec![0u8; size as usize];
    if unsafe { GetFileVersionInfoW(path.as_ptr(), 0, size, data.as_mut_ptr().cast()) } == 0 {
        return None;
    }
    // Query results point into data. Lengths are bytes for binary blocks and UTF-16
    // code units for strings. CoreCLR can use placeholder numbers in the fixed block.
    let query = |key: &str| {
        let key: Vec<_> = key.encode_utf16().chain([0]).collect();
        let mut info = null_mut();
        let mut len = 0;
        let ok = unsafe { VerQueryValueW(data.as_ptr().cast(), key.as_ptr(), &mut info, &mut len) };
        (ok != 0 && len > 0).then_some((info, len as usize))
    };
    let (info, len) = query("\\")?;
    if len < size_of::<VS_FIXEDFILEINFO>() {
        return None;
    }
    let version = unsafe { info.cast::<VS_FIXEDFILEINFO>().read_unaligned() };
    let (high, low) = (version.dwFileVersionMS, version.dwFileVersionLS);
    let file = format!(
        "{}.{}.{}.{}",
        high >> 16,
        high & 65535,
        low >> 16,
        low & 65535
    );
    let product = query(r"\VarFileInfo\Translation").and_then(|(ptr, bytes)| {
        if bytes < 4 {
            return None;
        }
        let [lang, page] = unsafe { ptr.cast::<[u16; 2]>().read_unaligned() };
        let key = format!(r"\StringFileInfo\{lang:04x}{page:04x}\ProductVersion");
        let (ptr, len) = query(&key)?;
        let text = unsafe { std::slice::from_raw_parts(ptr.cast::<u16>(), len) };
        Some(
            String::from_utf16_lossy(text)
                .trim_end_matches('\0')
                .to_owned(),
        )
    });
    Some(json!({"fileVersion": file, "productVersion": product}))
}

fn mounted_version(resources: &Path, package: &Version) -> Option<Version> {
    let manifest = fs::read_to_string(
        resources
            .join(package.to_string())
            .join("Mount/MountResource.txt"),
    )
    .ok()?;
    manifest
        .split("::Del::")
        .next()?
        .lines()
        .filter_map(|line| {
            line.strip_prefix("Resource/")?
                .split_once('/')?
                .0
                .parse()
                .ok()
        })
        .max()
}

fn game_info(game: &Path, quality: Option<ResourceTier>) -> Option<Value> {
    let root = game.parent()?;
    let tier = quality.or_else(|| launcher::quality(game)?.selected);
    let resources = root.join("Client/Saved/Resources");
    let bundle = tier.and_then(|tier| {
        let config = storage::read(&root.join("launcherDownloadConfig.json")).ok()?;
        config["bundles"][tier.as_str().to_ascii_uppercase()]["version"]
            .as_str()?
            .parse::<Version>()
            .ok()
    });
    // A launcher update can change the bundle version while the game still
    // uses the previous package's resource directory.
    let package = bundle
        .clone()
        .filter(|v| {
            resources
                .join(v.to_string())
                .join("Mount/MountResource.txt")
                .is_file()
        })
        .or_else(|| {
            fs::read_dir(&resources)
                .ok()?
                .flatten()
                .filter(|entry| entry.path().join("Mount/MountResource.txt").is_file())
                .filter_map(|entry| entry.file_name().to_str()?.parse::<Version>().ok())
                .max()
        });
    let binaries = root.join("Client/Binaries/Win64");
    Some(json!({
        "channel": launcher::channel(game),
        "weGame": launcher::is_wegame(game),
        "quality": tier,
        "packageType": tier.and_then(|t| game::package_type(root, t.as_str()).ok().flatten()),
        "launcherBundleVersion": bundle,
        "packageVersion": package,
        "mountedResourceVersion": package.as_ref().and_then(|v| mounted_version(&resources, v)),
        "client": file_versions(&binaries.join("Client-Win64-Shipping.exe")),
        "coreClr": file_versions(&binaries.join("coreclr.dll")),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_selected_package_and_mounted_resources_only() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mount = root.join("Client/Saved/Resources/4.0.0/Mount");
        fs::create_dir_all(&mount).unwrap();
        fs::create_dir_all(root.join("Client/Saved/Resources/5.0.0")).unwrap();
        fs::write(
            root.join("launcherDownloadConfig.json"),
            r#"{"bundles":{"SD":{"version":"4.0.3"},"HD":{"version":"5.0.0"}}}"#,
        )
        .unwrap();
        fs::write(
            mount.join("MountResource.txt"),
            "::Mount::\nResource/4.0.9/a,1\nResource/4.0.13/b,2\n::Del::\nResource/4.0.15/c,3",
        )
        .unwrap();
        let game = root.join("Wuthering Waves.exe");
        let info = game_info(&game, Some(ResourceTier::Sd)).unwrap();
        assert_eq!(info["launcherBundleVersion"], "4.0.3");
        assert_eq!(info["packageVersion"], "4.0.0");
        assert_eq!(info["mountedResourceVersion"], "4.0.13");
        assert!(info["coreClr"].is_null());
        assert!(
            !info
                .to_string()
                .contains(root.file_name().unwrap().to_str().unwrap())
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires a local game installation"]
    fn installed_game_environment() {
        let game = launcher::detect("").expect("installed game");
        let info = game_info(Path::new(&game), None).unwrap();
        println!(
            "Game: {info}\nWindows: {:?}\nHardware: {}",
            windows(),
            hardware()
        );
        let token = token::token_status().unwrap();
        println!(
            "Token: {} | WebView2: {:?}",
            json!(token),
            tauri::webview_version()
        );
        assert!(info["packageVersion"].is_string());
        assert!(info["coreClr"]["productVersion"].is_string());
    }
}
