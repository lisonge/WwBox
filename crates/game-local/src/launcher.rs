mod running;
pub use running::game_running;

use base64::Engine;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use wuwa_protocol::{GameChannel, GameInstall};

fn launcher_cache(launcher: &Path, name: &str) -> Option<Value> {
    let text = fs::read_to_string(launcher.join("kr_game_cache").join(name)).ok()?;
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(text.trim())
        .ok()?;
    bytes.iter_mut().for_each(|v| *v ^= 0x63);
    serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes)).ok()
}

const GAME_EXE: &str = "Wuthering Waves.exe";
const LAUNCHERS: [&str; 3] = ["launcher.exe", "launcher_main.exe", "KRLauncher.exe"];
const SHIPPING: &str = "Client/Binaries/Win64/Client-Win64-Shipping.exe";

fn is_shipping_exe(name: &str) -> bool {
    Path::new(SHIPPING)
        .file_name()
        .unwrap()
        .eq_ignore_ascii_case(name)
}

fn is_wegame(root: &Path) -> bool {
    crate::read_json(&root.join("rail_files/rail_game_identify.json"))
        .ok()
        .is_some_and(|v| v["game_id"] == "2002137" || v["game_id"] == 2002137)
}

const MAINLAND_SDK: &str = "Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland";
const BILIBILI_RES: &str = "KRSDKRes/Bilibili";

pub fn channel(game: &Path) -> GameChannel {
    game_root(game).map_or(GameChannel::Unknown, channel_at_root)
}

pub fn channel_at_root(root: &Path) -> GameChannel {
    if is_wegame(root) {
        return GameChannel::WeGame;
    }
    let manifest = crate::read_json(&root.join("launcherDownloadConfig.json")).ok();
    let app_id = manifest.as_ref().and_then(|v| {
        let id = &v["appId"];
        id.as_u64().or_else(|| id.as_str()?.parse().ok())
    });
    let sdk = root.join(MAINLAND_SDK);
    if app_id == Some(10004) || sdk.join(BILIBILI_RES).is_dir() {
        return GameChannel::Bilibili;
    }
    if app_id == Some(10003) {
        return GameChannel::Official;
    }
    // Store builds can share the global launcher manifest and SDK.
    let under = |name: &str| {
        root.ancestors()
            .any(|p| p.file_name().is_some_and(|n| n.eq_ignore_ascii_case(name)))
    };
    if root.join(".egstore").is_dir()
        || root.parent().is_some_and(|p| p.join(".egstore").is_dir())
        || under("Epic Games")
        || under("WutheringWavesj3oFh")
    {
        return GameChannel::GlobalEpic;
    }
    if root.join("steam_api64.dll").is_file()
        || root.join("Client/Binaries/Win64/steam_api64.dll").is_file()
        || under("steamapps")
    {
        return GameChannel::GlobalSteam;
    }
    if app_id == Some(50004) {
        return GameChannel::GlobalOfficial;
    }
    if root
        .join("Client/Binaries/Win64/ThirdParty/KrPcSdk_Global")
        .is_dir()
    {
        return GameChannel::Global;
    }
    if sdk.is_dir() {
        return GameChannel::Official;
    }
    GameChannel::Unknown
}

pub fn game_root(path: &Path) -> Option<&Path> {
    let root = path.parent()?;
    (path.file_name()?.eq_ignore_ascii_case(GAME_EXE)
        && path.is_file()
        && root.join(SHIPPING).is_file())
    .then_some(root)
}

pub fn valid(path: &Path) -> bool {
    game_root(path).is_some()
}

fn selected_bundle(launcher: &Path) -> Option<String> {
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
        .filter_map(|scope| scope["bundleName"].as_str())
        .find(|name| !name.is_empty())
        .map(str::to_owned)
}

fn cached_game(launcher: &Path) -> Option<PathBuf> {
    cached_games(launcher).into_iter().next()
}

/// Every valid install the launcher cache lists, most recently used first.
fn cached_games(launcher: &Path) -> Vec<PathBuf> {
    let Some(config) = launcher_cache(launcher, "kr_game_temp.bin") else {
        return Vec::new();
    };
    // The launcher stores the installation paths as a JSON string inside the cache.
    let Some(resources) = config["resources"]
        .as_str()
        .and_then(|text| serde_json::from_str::<Vec<Value>>(text).ok())
    else {
        return Vec::new();
    };
    let mut order: Vec<usize> = (0..resources.len()).collect();
    if let Some(bundle) = selected_bundle(launcher) {
        order.sort_by_key(|&index| {
            !resources[index]["bundleName"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(&bundle))
        });
    }
    order
        .into_iter()
        .filter_map(|index| resources.get(index))
    .filter_map(|r| r["installDirPath"].as_str())
    .filter_map(|dir| {
        let game = Path::new(dir).join(GAME_EXE);
        valid(&game).then_some(game)
    })
    .collect()
}

/// Every install directly under `root` (launcher root or the game folder itself).
fn installed_games(root: &Path) -> Vec<PathBuf> {    let mut games = Vec::new();
    let direct = root.join(GAME_EXE);
    if valid(&direct) {
        games.push(direct);
    }
    let subdir = root.join("Wuthering Waves Game").join(GAME_EXE);
    if valid(&subdir) && !games.contains(&subdir) {
        games.push(subdir);
    }
    for game in cached_games(root) {
        if !games.contains(&game) {
            games.push(game);
        }
    }
    games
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

fn launcher_games(root: &Path) -> Vec<PathBuf> {
    let mut games = installed_games(root);
    // The versioned launcher binaries live one level below the shared cache.
    if games.is_empty() && root.join("Assets/KRApp.conf").is_file() {
        if let Some(parent) = root.parent() {
            games = installed_games(parent);
        }
    }
    games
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
    if is_shipping_exe(name) {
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
    detect_games(saved).into_iter().next()
}

/// Every distinct install found on this machine: the saved path, all launcher
/// registry entries, then the well-known filesystem locations. Ordering is
/// discovery order (saved first), so callers that only want one can take the
/// first entry and keep the previous behavior.
pub fn detect_games(saved: &str) -> Vec<PathBuf> {
    let mut games: Vec<PathBuf> = Vec::new();
    let push = |game: PathBuf, games: &mut Vec<PathBuf>| {
        if !games.contains(&game) {
            games.push(game);
        }
    };
    if let Some(game) = resolve(Path::new(saved)) {
        push(game, &mut games);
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
                    {
                        for game in launcher_games(&dir) {
                            push(game, &mut games);
                        }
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
        for suffix in SCAN_SUFFIXES {
            for game in installed_games(&root.join(suffix)) {
                push(game, &mut games);
            }
        }
    }
    games
}

/// Well-known install roots per drive, official and partner distributions.
const SCAN_SUFFIXES: [&str; 16] = [
    "Program Files/Wuthering Waves",
    "Program Files (x86)/Wuthering Waves",
    "Program Files/Wuthering Waves bilibili",
    "Program Files (x86)/Wuthering Waves bilibili",
    "Program Files/Kuro Games",
    "Program Files (x86)/Kuro Games",
    "Wuthering Waves",
    "Wuthering Waves bilibili",
    "Wuthering Waves Game",
    "Games/Wuthering Waves",
    "WeGameApps/rail_apps/Wuthering Waves(2002137)",
    "SteamLibrary/steamapps/common/Wuthering Waves",
    "Program Files (x86)/Steam/steamapps/common/Wuthering Waves",
    "Steam/steamapps/common/Wuthering Waves",
    "Program Files/Epic Games/WutheringWavesj3oFh",
    "Epic Games/WutheringWavesj3oFh",
];

pub fn detect(saved: &str) -> Option<String> {
    detect_path(saved).map(|p| p.to_string_lossy().into_owned())
}

/// All installs with their distribution channel.
pub fn detect_installs(saved: &str) -> Vec<GameInstall> {
    detect_games(saved)
        .into_iter()
        .map(|path| GameInstall {
            path: path.to_string_lossy().into_owned(),
            channel: channel(&path),
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::Engine;
    use serde_json::json;
    use std::fs;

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
    fn launcher_prefers_cached_active_bundle_and_skips_stale_locations() {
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
    fn installed_games_collects_every_cached_install() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let hd = install(&root.join("Games/HD"));
        let sd = install(&root.join("Games/SD"));
        write_cache(
            &root,
            "kr_game_temp.bin",
            json!({"resources":json!([
                {"resId":"10004","bundleName":"HD","installDirPath":hd.parent()},
                {"resId":"10004","bundleName":"SD","installDirPath":sd.parent()},
            ]).to_string()}),
        );
        let games = installed_games(&root);
        assert_eq!(games, vec![hd.clone(), sd.clone()]);
        assert_eq!(channel(&hd), GameChannel::Unknown);
        // The cached bundle order still wins when the launcher reports one.
        write_cache(
            &root,
            "platform_ui_state.bin",
            json!({"activeGameScope":{"gameIdentity":"Aki","bundleName":"SD"}}),
        );
        assert_eq!(installed_games(&root), vec![sd.clone(), hd.clone()]);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn detects_channels_from_the_installed_game() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let game = install(&root);
        assert_eq!(channel(&game), GameChannel::Unknown);
        for (app_id, expected) in [
            ("10003", GameChannel::Official),
            ("10004", GameChannel::Bilibili),
            ("50004", GameChannel::GlobalOfficial),
        ] {
            fs::write(
                root.join("launcherDownloadConfig.json"),
                json!({"appId": app_id}).to_string(),
            )
            .unwrap();
            assert_eq!(channel(&game), expected);
        }
        fs::create_dir(root.join("rail_files")).unwrap();
        fs::write(
            root.join("rail_files/rail_game_identify.json"),
            br#"{"game_id":2002137}"#,
        )
        .unwrap();
        assert_eq!(channel(&game), GameChannel::WeGame);
        fs::remove_file(root.join(SHIPPING)).unwrap();
        assert_eq!(channel(&game), GameChannel::Unknown);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn distinguishes_global_distributions_with_shared_sdk_and_manifest() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let game = install(&root);
        fs::create_dir_all(root.join("Client/Binaries/Win64/ThirdParty/KrPcSdk_Global")).unwrap();
        assert_eq!(channel(&game), GameChannel::Global);
        fs::write(root.join("launcherDownloadConfig.json"), br#"{"appId":50004}"#).unwrap();
        assert_eq!(channel(&game), GameChannel::GlobalOfficial);
        let steam = root.join("Client/Binaries/Win64/steam_api64.dll");
        fs::write(&steam, b"fixture").unwrap();
        assert_eq!(channel(&game), GameChannel::GlobalSteam);
        fs::remove_file(steam).unwrap();
        fs::create_dir(root.join(".egstore")).unwrap();
        assert_eq!(channel(&game), GameChannel::GlobalEpic);
        for (folder, expected) in [
            ("steamapps/common/Wuthering Waves", GameChannel::GlobalSteam),
            ("Epic Games/WutheringWavesj3oFh", GameChannel::GlobalEpic),
        ] {
            assert_eq!(channel(&install(&root.join(folder))), expected);
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires a local game installation"]
    fn installed_game_preflight() {
        for install in detect_installs("") {
            println!(
                "Game: {} | channel: {:?}",
                install.path, install.channel
            );
        }
        assert!(!detect_installs("").is_empty());
    }
}
