use base64::Engine;
use serde_json::{Value, json};
use std::{
    fs,
    path::{Path, PathBuf},
};

const GAME_EXE: &str = "Wuthering Waves.exe";
const SHIPPING: &str = "Client/Binaries/Win64/Client-Win64-Shipping.exe";

pub fn valid(path: &Path) -> bool {
    path.file_name()
        .is_some_and(|n| n.eq_ignore_ascii_case(GAME_EXE))
        && path.is_file()
        && path.parent().is_some_and(|r| r.join(SHIPPING).is_file())
}

fn cache(root: &Path, name: &str) -> Option<Value> {
    let text = fs::read_to_string(root.join("kr_game_cache").join(name)).ok()?;
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(text.trim())
        .ok()?;
    bytes.iter_mut().for_each(|v| *v ^= 0x63);
    serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes)).ok()
}

fn selected_tier(launcher: &Path) -> Option<String> {
    let state = cache(launcher, "platform_ui_state.bin")?;
    let active = &state["activeGameScope"];
    let recent = &state["recentGames"]["Aki"];
    let scopes = [
        (active["gameIdentity"] == "Aki").then_some(active),
        Some(recent),
    ];
    scopes
        .into_iter()
        .flatten()
        .filter_map(|s| s["bundleName"].as_str().map(str::to_lowercase))
        .find(|s| ["sd", "hd", "uhd"].contains(&s.as_str()))
}

fn cached_game(launcher: &Path) -> Option<PathBuf> {
    let config = cache(launcher, "kr_game_temp.bin")?;
    // The launcher stores the per-tier locations as a JSON string inside the cache.
    let mut resources: Vec<Value> = serde_json::from_str(config["resources"].as_str()?).ok()?;
    if let Some(tier) = selected_tier(launcher) {
        resources.sort_by_key(|r| {
            !r["bundleName"]
                .as_str()
                .is_some_and(|s| s.eq_ignore_ascii_case(&tier))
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
    if name.eq_ignore_ascii_case("launcher.exe") || name.eq_ignore_ascii_case("KRLauncher.exe") {
        return installed_game(root);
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
                if ![&name, &sub].iter().any(|s| {
                    s.to_ascii_lowercase().contains("wuthering")
                        || s.contains("鸣潮")
                        || s.contains("鳴潮")
                }) {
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
                        && let Some(game) = installed_game(&dir)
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

pub fn quality(path: &Path) -> Option<Value> {
    if !valid(path) {
        return None;
    }
    let root = path.parent()?;
    let tiers: Vec<_> = ["hd", "sd", "uhd"]
        .into_iter()
        .filter(|tier| {
            fs::read_dir(root.join("Client/Content").join(tier.to_uppercase())).is_ok_and(|files| {
                files.flatten().any(|f| {
                    f.path().extension().is_some_and(|e| e == "pak")
                        && f.path().with_extension("sig").is_file()
                        && f.metadata().is_ok_and(|m| m.len() > 0)
                })
            })
        })
        .collect();
    let mut selected = root
        .parent()
        .and_then(selected_tier)
        .or_else(|| tiers.first().map(|s| s.to_string()));
    if selected.is_none()
        && let Ok(manifest) = crate::storage::read(&root.join("launcherDownloadConfig.json"))
        && let Some(bundles) = manifest["bundles"].as_object()
    {
        let choices: Vec<_> = bundles
            .keys()
            .map(|s| s.to_lowercase())
            .filter(|s| ["sd", "hd", "uhd"].contains(&s.as_str()))
            .collect();
        if choices.len() == 1 {
            selected = choices.into_iter().next();
        }
    }
    Some(json!({"selected":selected,"localTiers":tiers,"wegame":crate::wegame::is_wegame(path)}))
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(quality(&game).unwrap()["selected"], "uhd");
        fs::remove_file(root.join("kr_game_cache/platform_ui_state.bin")).unwrap();
        fs::create_dir_all(root.join("game/Client/Content/SD")).unwrap();
        fs::write(root.join("game/Client/Content/SD/data.pak"), b"data").unwrap();
        fs::write(root.join("game/Client/Content/SD/data.sig"), b"sig").unwrap();
        let detected = quality(&game).unwrap();
        assert_eq!(detected["selected"], "sd");
        assert_eq!(detected["localTiers"], json!(["sd"]));
        fs::remove_dir_all(root).unwrap();
    }
}
