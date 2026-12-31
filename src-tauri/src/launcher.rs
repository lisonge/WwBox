mod running;
pub use running::{Running, running_programs};
use serde_json::Value;
use std::{
    fs,
    path::{Path, PathBuf},
};
use wuwa_protocol::{GameChannel, GameQuality, ResourceTier};
use wuwa_rust_probe::game::launcher_cache;

const GAME_EXE: &str = "Wuthering Waves.exe";
const LAUNCHERS: [&str; 3] = ["launcher.exe", "launcher_main.exe", "KRLauncher.exe"];
const SHIPPING: &str = "Client/Binaries/Win64/Client-Win64-Shipping.exe";

pub fn is_wegame(game: &Path) -> bool {
    game.parent()
        .and_then(|p| crate::storage::read(&p.join("rail_files/rail_game_identify.json")).ok())
        .is_some_and(|v| v["game_id"] == "2002137" || v["game_id"] == 2002137)
}

pub const MAINLAND_SDK: &str = "Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland";
pub const BILIBILI_RES: &str = "KRSDKRes/Bilibili";

pub fn channel(game: &Path) -> GameChannel {
    let Some(root) = game.parent() else {
        return GameChannel::Unknown;
    };
    if is_wegame(game) {
        return GameChannel::WeGame;
    }
    let manifest = crate::storage::read(&root.join("launcherDownloadConfig.json")).ok();
    let app_id = manifest.as_ref().and_then(|v| {
        let id = &v["appId"];
        id.as_u64().or_else(|| id.as_str()?.parse().ok())
    });
    match app_id {
        Some(10004) => return GameChannel::Bilibili,
        Some(50004) => return GameChannel::Global,
        _ => {}
    }
    let sdk = root.join(MAINLAND_SDK);
    if sdk.join(BILIBILI_RES).is_dir() {
        return GameChannel::Bilibili;
    }
    if root
        .join("Client/Binaries/Win64/ThirdParty/KrPcSdk_Global")
        .is_dir()
    {
        return GameChannel::Global;
    }
    // Store installations can omit the launcher manifest, particularly Steam Fullpackage.
    if root.join(".egstore").is_dir()
        || root.parent().is_some_and(|p| p.join(".egstore").is_dir())
        || root.join("steam_api64.dll").is_file()
        || root.join("Client/Binaries/Win64/steam_api64.dll").is_file()
        || root.ancestors().any(|p| {
            p.file_name().is_some_and(|n| {
                n.eq_ignore_ascii_case("steamapps")
                    || n.eq_ignore_ascii_case("Epic Games")
                    || n.eq_ignore_ascii_case("WutheringWavesj3oFh")
            })
        })
    {
        return GameChannel::Global;
    }
    if app_id == Some(10003) || sdk.is_dir() {
        return GameChannel::Official;
    }
    GameChannel::Unknown
}

pub fn valid(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case(GAME_EXE))
        && path.is_file()
        && path.parent().is_some_and(|r| r.join(SHIPPING).is_file())
}

fn tier(name: &str) -> Option<ResourceTier> {
    [ResourceTier::Sd, ResourceTier::Hd, ResourceTier::Uhd]
        .into_iter()
        .find(|t| t.as_str().eq_ignore_ascii_case(name))
}

fn selected_tier(launcher: &Path) -> Option<ResourceTier> {
    let state = launcher_cache(launcher, "platform_ui_state.bin")?;
    let active = &state["activeGameScope"];
    let recent = &state["recentGames"]["Aki"];
    let scopes = [
        (active["gameIdentity"] == "Aki").then_some(active),
        Some(recent),
    ];
    scopes
        .into_iter()
        .flatten()
        .find_map(|s| tier(s["bundleName"].as_str()?))
}

fn cached_game(launcher: &Path) -> Option<PathBuf> {
    let config = launcher_cache(launcher, "kr_game_temp.bin")?;
    // The launcher stores the per-tier locations as a JSON string inside the cache.
    let mut resources: Vec<Value> = serde_json::from_str(config["resources"].as_str()?).ok()?;
    if let Some(tier) = selected_tier(launcher) {
        resources.sort_by_key(|r| {
            !r["bundleName"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(tier.as_str()))
        });
    }
    resources
        .iter()
        .filter_map(|r| r["installDirPath"].as_str())
        .map(|dir| Path::new(dir).join(GAME_EXE))
        .find(|p| valid(p))
}

fn installed_game(root: &Path) -> Option<PathBuf> {
    let game = root.join(GAME_EXE);
    if valid(&game) {
        return Some(game);
    }
    cached_game(root).or_else(|| {
        let game = root.join("Wuthering Waves Game").join(GAME_EXE);
        valid(&game).then_some(game)
    })
}

fn launcher_game(root: &Path) -> Option<PathBuf> {
    // The versioned launcher binaries live one level below the shared cache.
    installed_game(root).or_else(|| {
        if root.join("Assets/KRApp.conf").is_file() {
            return installed_game(root.parent()?);
        }
        None
    })
}

pub fn resolve(path: &Path) -> Option<PathBuf> {
    if valid(path) {
        return Some(path.to_owned());
    }
    if !path.is_file() {
        return None;
    }
    let name = path.file_name()?.to_str()?;
    let root = path.parent()?;
    if name.eq_ignore_ascii_case("Client-Win64-Shipping.exe") {
        let game = root.ancestors().nth(3)?.join(GAME_EXE);
        return valid(&game).then_some(game);
    }
    if LAUNCHERS.iter().any(|exe| name.eq_ignore_ascii_case(exe)) {
        return launcher_game(root);
    }
    None
}

pub fn normalize(input: String) -> String {
    resolve(Path::new(&input))
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or(input)
}

fn registry_root(value: &str) -> Option<PathBuf> {
    let value = value.trim();
    // DisplayIcon and UninstallString can include quotes, an icon index or arguments.
    let path = if let Some(quoted) = value.strip_prefix('"') {
        quoted.split('"').next()?
    } else if let Some(end) = value.to_ascii_lowercase().find(".exe") {
        &value[..end + 4]
    } else {
        value
    };
    let path = Path::new(path);
    if !path.is_absolute() {
        return None;
    }
    if path
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("exe"))
    {
        return path.parent().map(Path::to_owned);
    }
    Some(path.to_owned())
}

fn is_launcher_name(name: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [
        "wuthering",
        "鸣潮",
        "鳴潮",
        "库洛游戏",
        "庫洛遊戲",
        "kuro games",
    ]
    .iter()
    .any(|part| name.contains(part))
}

fn detect_path(saved: &str) -> Option<PathBuf> {
    if let Some(game) = resolve(Path::new(saved)) {
        return Some(game);
    }
    for hive in [
        winreg::enums::HKEY_LOCAL_MACHINE,
        winreg::enums::HKEY_CURRENT_USER,
    ] {
        for key in [
            "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
            "SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall",
        ] {
            let Ok(root) = winreg::RegKey::predef(hive).open_subkey(key) else {
                continue;
            };
            for sub in root.enum_keys().flatten() {
                let Ok(key) = root.open_subkey(&sub) else {
                    continue;
                };
                let name: String = key.get_value("DisplayName").unwrap_or_default();
                if !is_launcher_name(&name) && !is_launcher_name(&sub) {
                    continue;
                }
                for field in [
                    "InstallLocation",
                    "InstallPath",
                    "LauncherPath",
                    "DisplayIcon",
                    "UninstallString",
                ] {
                    if let Ok(value) = key.get_value::<String, _>(field)
                        && let Some(dir) = registry_root(&value)
                        && let Some(game) = launcher_game(&dir)
                    {
                        return Some(game);
                    }
                }
            }
        }
    }
    for drive in 'C'..='Z' {
        let root = PathBuf::from(format!("{drive}:/"));
        if !root.is_dir() {
            continue;
        }
        for suffix in [
            "Program Files/Wuthering Waves",
            "Program Files (x86)/Wuthering Waves",
            "Program Files/Kuro Games",
            "Program Files (x86)/Kuro Games",
            "Wuthering Waves",
            "Wuthering Waves Game",
            "Games/Wuthering Waves",
            "WeGameApps/rail_apps/Wuthering Waves(2002137)",
            "SteamLibrary/steamapps/common/Wuthering Waves",
            "Program Files (x86)/Steam/steamapps/common/Wuthering Waves",
            "Steam/steamapps/common/Wuthering Waves",
            "Program Files/Epic Games/WutheringWavesj3oFh",
            "Epic Games/WutheringWavesj3oFh",
        ] {
            if let Some(game) = installed_game(&root.join(suffix)) {
                return Some(game);
            }
        }
    }
    None
}

pub fn detect(saved: &str) -> Option<String> {
    detect_path(saved).map(|p| p.to_string_lossy().into_owned())
}

fn manifest_tier(root: &Path) -> Option<ResourceTier> {
    let manifest = crate::storage::read(&root.join("launcherDownloadConfig.json")).ok()?;
    let mut tiers = manifest["bundles"]
        .as_object()?
        .keys()
        .filter_map(|s| tier(s));
    let tier = tiers.next()?;
    tiers.next().is_none().then_some(tier)
}

pub fn quality(path: &Path) -> Option<GameQuality> {
    if !valid(path) {
        return None;
    }
    let root = path.parent()?;
    let tiers: Vec<_> = [ResourceTier::Hd, ResourceTier::Sd, ResourceTier::Uhd]
        .into_iter()
        .filter(|tier| {
            fs::read_dir(
                root.join("Client/Content")
                    .join(tier.as_str().to_uppercase()),
            )
            .is_ok_and(|files| {
                files.flatten().any(|f| {
                    f.path().extension().is_some_and(|e| e == "pak")
                        && f.path().with_extension("sig").is_file()
                        && f.metadata().is_ok_and(|m| m.len() > 0)
                })
            })
        })
        .collect();
    let preferred = root.parent().and_then(selected_tier);
    let selected = if let Some(first) = tiers.first() {
        preferred.filter(|s| tiers.contains(s)).or(Some(*first))
    } else {
        manifest_tier(root).or(preferred)
    };
    let channel = channel(path);
    Some(GameQuality {
        channel,
        selected,
        local_tiers: tiers,
        wegame: channel == GameChannel::WeGame,
        running_programs: vec![],
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::json;

    fn install(dir: &Path) -> PathBuf {
        let game = dir.join(GAME_EXE);
        let shipping = dir.join(SHIPPING);
        fs::create_dir_all(shipping.parent().unwrap()).unwrap();
        fs::write(&game, b"fixture").unwrap();
        fs::write(shipping, b"fixture").unwrap();
        game
    }

    fn write_cache(root: &Path, name: &str, data: Value) {
        fs::create_dir_all(root.join("kr_game_cache")).unwrap();
        let bytes: Vec<_> = data.to_string().bytes().map(|b| b ^ 0x63).collect();
        fs::write(
            root.join("kr_game_cache").join(name),
            base64::engine::general_purpose::STANDARD.encode(bytes),
        )
        .unwrap();
    }

    #[test]
    fn resolves_launcher_game_and_shipping_to_the_same_executable() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let dir = root.join("Wuthering Waves Game");
        let game = install(&dir);
        let launcher = root.join("launcher.exe");
        fs::write(&launcher, b"fixture").unwrap();
        let shipping = dir.join(SHIPPING);
        for path in [&launcher, &game, &shipping] {
            assert_eq!(resolve(path).as_ref(), Some(&game));
            assert_eq!(
                normalize(path.to_string_lossy().into_owned()),
                game.to_string_lossy()
            );
        }
        assert_eq!(installed_game(&dir), Some(game.clone()));
        assert_eq!(detect_path(&launcher.to_string_lossy()), Some(game.clone()));
        fs::remove_file(shipping).unwrap();
        assert!(resolve(&game).is_none());
        assert!(resolve(&launcher).is_none());
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn registry_locations_support_directories_icons_and_uninstall_commands() {
        for name in [
            "KRInstall Wuthering Waves",
            "库洛游戏",
            "庫洛遊戲",
            "Kuro Games",
        ] {
            assert!(is_launcher_name(name));
        }
        assert!(!is_launcher_name("Unrelated Launcher"));
        let dir = Path::new(r"D:\Games\Wuthering Waves");
        for value in [
            r"D:\Games\Wuthering Waves",
            r#""D:\Games\Wuthering Waves\launcher.exe",0"#,
            r"D:\Games\Wuthering Waves\launcher.exe,0",
            r#""D:\Games\Wuthering Waves\uninst.exe" /S"#,
        ] {
            assert_eq!(registry_root(value).as_deref(), Some(dir));
        }
        assert!(registry_root("").is_none());
    }

    #[test]
    fn platform_launcher_uses_recent_aki_when_another_game_is_active() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let version = root.join("3.2.0.2");
        fs::create_dir_all(version.join("Assets")).unwrap();
        fs::write(version.join("Assets/KRApp.conf"), b"fixture").unwrap();
        let hd = install(&root.join("Games/HD"));
        let sd = install(&root.join("Games/SD"));
        write_cache(
            &root,
            "kr_game_temp.bin",
            json!({
                "resources":json!([
                    {"resId":"10012","bundleName":"SD","installDirPath":root.join("Haru")},
                    {"resId":"10003","bundleName":"HD","installDirPath":hd.parent()},
                    {"resId":"10003","bundleName":"SD","installDirPath":sd.parent()}
                ]).to_string()
            }),
        );
        write_cache(
            &root,
            "platform_ui_state.bin",
            json!({
                "activeGameScope":{"gameIdentity":"Haru","gameId":"G148","bundleName":"HD"},
                "recentGames":{"Aki":{"gameId":"G152","bundleName":"SD"}}
            }),
        );
        for exe in [
            root.join("launcher.exe"),
            version.join("launcher_main.exe"),
            version.join("launcher.exe"),
        ] {
            fs::write(&exe, b"fixture").unwrap();
            assert_eq!(resolve(&exe).as_ref(), Some(&sd));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn launcher_prefers_cached_active_tier_and_skips_stale_locations() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let launcher = root.join("Launcher");
        let hd = install(&root.join("Games/HD"));
        let sd = install(&root.join("Games/SD"));
        let resources = json!([
            {"resId":"50004","bundleName":"HD","installDirPath":hd.parent()},
            {"resId":"50004","bundleName":"SD","installDirPath":sd.parent()},
        ]);
        write_cache(
            &launcher,
            "kr_game_temp.bin",
            json!({"resources":resources.to_string()}),
        );
        write_cache(
            &launcher,
            "platform_ui_state.bin",
            json!({
                "activeGameScope":{"gameIdentity":"Aki","gameId":"G153","bundleName":"SD"}
            }),
        );
        let exe = launcher.join("launcher.exe");
        fs::write(&exe, b"fixture").unwrap();
        assert_eq!(resolve(&exe), Some(sd.clone()));
        fs::remove_file(sd).unwrap();
        assert_eq!(resolve(&exe), Some(hd));
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn launcher_cache_quality_and_installed_tiers() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let game = install(&root.join("game"));
        write_cache(
            &root,
            "platform_ui_state.bin",
            json!({
                "activeGameScope":{"gameIdentity":"Aki","bundleName":"UHD"}
            }),
        );
        assert_eq!(quality(&game).unwrap().selected, Some(ResourceTier::Uhd));
        fs::write(
            root.join("game/launcherDownloadConfig.json"),
            br#"{"appId":"10003","bundles":{"SD":{"version":"4.0.0"}}}"#,
        )
        .unwrap();
        assert_eq!(quality(&game).unwrap().selected, Some(ResourceTier::Sd));
        fs::create_dir_all(root.join("game/Client/Content/SD")).unwrap();
        fs::write(root.join("game/Client/Content/SD/data.pak"), b"data").unwrap();
        fs::write(root.join("game/Client/Content/SD/data.sig"), b"sig").unwrap();
        let detected = quality(&game).unwrap();
        assert_eq!(detected.selected, Some(ResourceTier::Sd));
        assert_eq!(detected.local_tiers, [ResourceTier::Sd]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires a local game installation"]
    fn installed_game_preflight() {
        use wuwa_rust_probe::game;
        let path = detect_path("").expect("installed game");
        let root = path.parent().unwrap();
        game::verify(root).unwrap();
        let quality = quality(&path).unwrap();
        let tier = quality.selected.expect("automatic quality").as_str();
        let package = game::package_type(root, tier).unwrap();
        println!(
            "Game: {} | quality: {quality:?} | package: {package:?}",
            path.display()
        );
    }
}
