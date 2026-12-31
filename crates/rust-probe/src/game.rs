use crate::CaptureError;
use anyhow::{Context, Result, ensure};
use base64::Engine;
use regex::Regex;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::LazyLock,
};

pub fn ensure_not_running() -> Result<()> {
    let mut found = false;
    for_each_process(|_, name| {
        found |= name.eq_ignore_ascii_case("Client-Win64-Shipping.exe");
    })?;
    ensure!(!found, "game is already running; close it before launch");
    Ok(())
}

pub(crate) fn has_visible_main_window(pid: u32) -> bool {
    use std::ptr::{null, null_mut};
    use windows_sys::{
        Win32::UI::WindowsAndMessaging::{
            FindWindowExW, GW_OWNER, GetWindow, GetWindowThreadProcessId, IsWindowVisible,
        },
        w,
    };

    // The startup splash uses a different class. The main window title varies by locale.
    let mut window = null_mut();
    unsafe {
        loop {
            window = FindWindowExW(null_mut(), window, w!("UnrealWindow"), null());
            if window.is_null() {
                return false;
            }
            let mut process = 0;
            GetWindowThreadProcessId(window, &mut process);
            if process == pid
                && IsWindowVisible(window) != 0
                && GetWindow(window, GW_OWNER).is_null()
            {
                return true;
            }
        }
    }
}

pub fn for_each_process(mut visit: impl FnMut(u32, &str)) -> Result<()> {
    use windows_sys::Win32::{
        Foundation::{CloseHandle, INVALID_HANDLE_VALUE},
        System::Diagnostics::ToolHelp::*,
    };
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        ensure!(
            snapshot != INVALID_HANDLE_VALUE,
            "cannot enumerate processes"
        );
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of_val(&entry) as u32;
        let mut ok = Process32FirstW(snapshot, &mut entry);
        while ok != 0 {
            let n = entry
                .szExeFile
                .iter()
                .position(|&v| v == 0)
                .unwrap_or(entry.szExeFile.len());
            visit(
                entry.th32ProcessID,
                &String::from_utf16_lossy(&entry.szExeFile[..n]),
            );
            ok = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
    }
    Ok(())
}
pub fn launcher_cache(launcher: &Path, name: &str) -> Option<Value> {
    let text = fs::read_to_string(launcher.join("kr_game_cache").join(name)).ok()?;
    let mut bytes = base64::engine::general_purpose::STANDARD
        .decode(text.trim())
        .ok()?;
    bytes.iter_mut().for_each(|v| *v ^= 0x63);
    serde_json::from_slice(bytes.strip_prefix(&[239, 187, 191]).unwrap_or(&bytes)).ok()
}

fn package_preference(root: &Path, tier: &str) -> Option<String> {
    let manifest: Value =
        serde_json::from_slice(&fs::read(root.join("launcherDownloadConfig.json")).ok()?).ok()?;
    let app_id = manifest["appId"].as_str()?;
    let config = launcher_cache(root.parent()?, "kr_game_temp.bin")?;
    let prefs: Value = serde_json::from_str(config["packageTypePrefs"].as_str()?).ok()?;
    prefs[format!("{app_id}#{tier}")]["packageType"]
        .as_str()
        .map(str::to_owned)
}

pub fn package_type(root: &Path, quality: &str) -> Result<Option<String>> {
    let tier = quality.to_ascii_uppercase();
    let path = root.join("Client/Saved/LauncherBridge/PackageState.json");
    let package = if path.try_exists()? {
        let state: Value = serde_json::from_slice(&fs::read(path)?)?;
        state["tiers"][&tier]["packageType"]
            .as_str()
            .map(str::to_owned)
    } else {
        None
    };
    let package = package.or_else(|| package_preference(root, &tier));
    if let Some(value) = &package {
        ensure!(
            !value.is_empty()
                && value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"_-".contains(&b)),
            "invalid package type"
        );
    }
    Ok(package)
}
pub fn verify(root: &Path) -> Result<()> {
    fs::File::open(root.join("Client/Binaries/Win64/coreclr.dll"))
        .context(CaptureError::OpenRuntime)?;
    Ok(())
}
pub fn log(root: &Path) -> Result<String> {
    let mut bytes = fs::read(root.join("Client/Saved/Logs/Client.log"))?;
    let start = if bytes.starts_with(&[239, 187, 191]) {
        3
    } else {
        0
    };
    if bytes.get(start) != Some(&b'[') {
        for b in &mut bytes[start..] {
            *b ^= if *b & 1 == 1 { 0xa5 } else { 0xef };
        }
    }
    Ok(String::from_utf8_lossy(&bytes[start..]).into_owned())
}
fn current_session(line: &str, since: &str) -> bool {
    let Some((time, _)) = line.strip_prefix('[').and_then(|s| s.split_once(']')) else {
        return false;
    };
    // Compare local timestamps at millisecond precision, independent of separators.
    static TIMESTAMP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"^[0-9]{4}[.-][0-9]{2}[.-][0-9]{2}[- T][0-9]{2}[.:][0-9]{2}[.:][0-9]{2}[:.][0-9]{3}$",
        )
        .unwrap()
    });
    TIMESTAMP.is_match(time)
        && time
            .bytes()
            .filter(u8::is_ascii_digit)
            .ge(since.bytes().filter(u8::is_ascii_digit))
}

pub fn synchronized(text: &str, since: &str) -> bool {
    static SYNC: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\bAchievement\b.*(?:base[\s_]*data[\s_:.-]*(?:response|received)|sync(?:hronization)?[\s_:.-]*(?:complete|completed))\b").unwrap()
    });
    text.lines()
        .any(|line| SYNC.is_match(line) && current_session(line, since))
}
pub fn quests_synchronized(text: &str, since: &str) -> bool {
    text.lines().any(|line| {
        line.contains("finishedQuests: [")
            && line.trim_end().ends_with("]]")
            && current_session(line, since)
    })
}

pub fn current_uid<'a>(line: &'a str, since: &str) -> Option<&'a str> {
    static UID: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(?:设置\s*当前|\b(?:set\s*)?current)\s*uid\s*[:：=]?\s*(?:\[\s*uid\s*[:：=]\s*)?([1-9][0-9]*)(?:\]|\s|$)").unwrap()
    });
    let id = UID.captures(line)?.get(1)?.as_str();
    current_session(line, since).then_some(id)
}

pub fn uid(text: &str, since: &str) -> Result<String> {
    let mut uid = None;
    for id in text.lines().filter_map(|line| current_uid(line, since)) {
        ensure!(uid.is_none_or(|v| v == id), CaptureError::SessionChanged);
        uid = Some(id);
    }
    uid.map(str::to_owned).context(CaptureError::AccountUnknown)
}
fn pak_files(path: &Path, out: &mut Vec<PathBuf>) -> Result<()> {
    if !path.exists() {
        return Ok(());
    }
    for entry in fs::read_dir(path)? {
        let entry = entry?;
        let p = entry.path();
        if entry.file_type()?.is_dir() {
            pak_files(&p, out)?;
        } else if p.extension().is_some_and(|s| s.eq_ignore_ascii_case("pak"))
            && !p.to_string_lossy().to_lowercase().contains("\\video\\")
        {
            out.push(p);
        }
    }
    Ok(())
}
pub fn fingerprint_parts(root: &Path) -> Result<Vec<String>> {
    let mut parts = Vec::new();
    for name in ["LocalGameResources.json", "launcherDownloadConfig.json"] {
        let p = root.join(name);
        if p.exists() {
            parts.push(format!("{name}:{:X}", Sha256::digest(fs::read(p)?)));
        }
    }
    for folder in ["Client/Content/Paks", "Client/Saved/Resources"] {
        let mut files = Vec::new();
        pak_files(&root.join(folder), &mut files)?;
        // Match the legacy culture-sensitive Windows path ordering, including
        // punctuation (notably the _SD suffix versus the directory separator).
        let collator = crate::collation::Collator::new()?;
        let mut keyed = Vec::new();
        for file in files {
            let key = collator.key(&file.to_string_lossy().replace('/', "\\"))?;
            keyed.push((key, file));
        }
        keyed.sort_by(|a, b| a.0.cmp(&b.0));
        let files = keyed.into_iter().map(|(_, file)| file);
        for p in files {
            let m = p.metadata()?;
            let relative = p.strip_prefix(root)?.to_string_lossy().replace('/', "\\");
            parts.push(format!(
                "\\{relative}:{}:{}",
                m.len(),
                m.last_write_time() + 504911232000000000
            ));
        }
    }
    Ok(parts)
}
pub fn fingerprint(root: &Path) -> Result<String> {
    Ok(format!(
        "{:X}",
        Sha256::digest(fingerprint_parts(root)?.join("\n").as_bytes())
    ))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_a_visible_game_window_for_the_launched_pid_counts() {
        use std::ptr::{null, null_mut};
        use windows_sys::{Win32::UI::WindowsAndMessaging::*, w};

        let pid = std::process::id();
        unsafe {
            // Exercise the real window lookup off screen without activating the test windows.
            let create = |name| {
                let class = WNDCLASSW {
                    lpszClassName: name,
                    lpfnWndProc: Some(DefWindowProcW),
                    ..Default::default()
                };
                assert_ne!(RegisterClassW(&class), 0);
                let window = CreateWindowExW(
                    WS_EX_TOOLWINDOW | WS_EX_NOACTIVATE,
                    name,
                    null(),
                    WS_POPUP,
                    -32000,
                    -32000,
                    1,
                    1,
                    null_mut(),
                    null_mut(),
                    null_mut(),
                    null(),
                );
                assert!(!window.is_null());
                window
            };
            let splash = create(w!("SplashScreenClass"));
            ShowWindow(splash, SW_SHOWNOACTIVATE);
            let main = create(w!("UnrealWindow"));
            assert!(!has_visible_main_window(pid));
            ShowWindow(main, SW_SHOWNOACTIVATE);
            assert!(!has_visible_main_window(pid + 1));
            assert!(has_visible_main_window(pid));
            DestroyWindow(main);
            DestroyWindow(splash);
            UnregisterClassW(w!("UnrealWindow"), null_mut());
            UnregisterClassW(w!("SplashScreenClass"), null_mut());
        }
    }

    #[test]
    fn quest_sync_requires_a_complete_current_session_record() {
        let since = "2026.12.08-12.00.00:000";
        assert!(!quests_synchronized(
            "[2026.12.08-11.00.00:000] [finishedQuests: [1]]",
            since
        ));
        let line = "[2026.12.08-12.00.01:000] [finishedQuests: [1";
        assert!(!quests_synchronized(line, since));
        assert!(quests_synchronized(&format!("{line}]]"), since));
    }
    #[test]
    fn uid_is_current_session_only_and_rejects_account_switch() {
        let since = "2026.12.08-12.00.00:000";
        let old = "[2026.12.08-11.00.00:000][C#] 设置当前UID [UID: 123]";
        let current = "[2026.12.08-12.00.01:000][C#] 设置当前UID [UID: 456]";
        assert!(uid(old, since).is_err());
        assert_eq!(uid(&format!("{old}\n{current}"), since).unwrap(), "456");
        assert!(
            uid(
                &format!("{current}\n[2026.12.08-12.00.02:000][C#] 设置当前UID [UID: 789]"),
                since
            )
            .is_err()
        );
        assert!(!synchronized(
            "[2026.12.08-11.00.00:000] Achievement PhraseBaseData response",
            since
        ));
        assert!(synchronized(
            "[2026.12.08-12.00.01:000] Achievement PhraseBaseData response",
            since
        ));
    }

    #[test]
    fn session_markers_tolerate_format_changes_but_require_account_and_sync_context() {
        let since = "2026.12.08-12.00.00:000";
        let time = "[2026-12-08 12:00:01.123]";
        let log = format!("{time} SetCurrentUID = 456\n{time} [Achievement] BaseData: Response");
        assert_eq!(uid(&log, since).unwrap(), "456");
        assert!(synchronized(&log, since));
        assert!(synchronized(
            &format!("{time} Achievement sync completed"),
            since
        ));
        assert_eq!(
            uid(&format!("{time} 设置当前 UID [UID：456]"), since).unwrap(),
            "456"
        );
        assert!(uid(&format!("{log}\n{time} 设置当前UID [UID: 789]"), since).is_err());
        assert!(uid(&format!("{time} Friend [UID: 123]"), since).is_err());
        assert!(uid(&format!("{time} Current UID: 00123"), since).is_err());
        assert!(uid("SetCurrentUID = 123", since).is_err());
        assert!(!synchronized(
            &format!("{time} Achievement BaseData request"),
            since
        ));
        assert!(!synchronized(
            &format!("{time} [Other] PhraseBaseData response"),
            since
        ));
        assert!(!synchronized(
            "[2026-12-08 11:59:59.999] [Achievement] BaseData response",
            since
        ));
    }
}

#[cfg(test)]
mod regression_tests {
    use super::*;
    fn root(name: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("wuwa-{name}-{}", std::process::id()));
        fs::create_dir_all(&path).unwrap();
        path
    }
    #[test]
    fn package_state_overrides_launcher_preferences_for_the_same_app_and_tier() {
        let launcher = root("package");
        let game = launcher.join("Wuthering Waves Game");
        let bridge = game.join("Client/Saved/LauncherBridge");
        fs::create_dir_all(&bridge).unwrap();
        assert_eq!(package_type(&game, "sd").unwrap(), None);
        fs::write(
            game.join("launcherDownloadConfig.json"),
            br#"{"appId":"10003"}"#,
        )
        .unwrap();
        let cache = launcher.join("kr_game_cache");
        fs::create_dir_all(&cache).unwrap();
        let prefs = serde_json::json!({
            "10012#SD":{"packageType":"max"},
            "10003#SD":{"packageType":"min"},
            "10003#HD":{"packageType":"standard_v2"}
        });
        let config = serde_json::json!({"packageTypePrefs":prefs.to_string()});
        let bytes: Vec<_> = config.to_string().bytes().map(|b| b ^ 0x63).collect();
        fs::write(
            cache.join("kr_game_temp.bin"),
            base64::engine::general_purpose::STANDARD.encode(bytes),
        )
        .unwrap();
        assert_eq!(package_type(&game, "sd").unwrap().as_deref(), Some("min"));
        assert_eq!(package_type(&game, "uhd").unwrap(), None);
        assert_eq!(
            package_type(&game, "hd").unwrap().as_deref(),
            Some("standard_v2")
        );
        let state = bridge.join("PackageState.json");
        fs::write(
            &state,
            br#"{"schemaVersion":1,"tiers":{"SD":{"packageType":"max"}}}"#,
        )
        .unwrap();
        assert_eq!(package_type(&game, "sd").unwrap().as_deref(), Some("max"));
        assert_eq!(
            package_type(&game, "hd").unwrap().as_deref(),
            Some("standard_v2")
        );
        fs::write(state, br#"{"tiers":{"SD":{"packageType":"min -other"}}}"#).unwrap();
        assert!(package_type(&game, "sd").is_err());
        fs::remove_dir_all(launcher).unwrap();
    }

    #[test]
    fn fingerprint_matches_fixed_golden_and_ignores_video() {
        let root = root("fingerprint");
        fs::write(
            root.join("LocalGameResources.json"),
            br#"{"version":"fixture"}"#,
        )
        .unwrap();
        fs::write(
            root.join("launcherDownloadConfig.json"),
            br#"{"bundles":{}}"#,
        )
        .unwrap();
        let timestamp = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1735787045);
        for (name, size) in [
            ("Client/Content/Paks/pakchunk2.pak", 2),
            ("Client/Content/Paks/pakchunk10.pak", 4),
            ("Client/Saved/Resources/patch/resource.pak", 3),
            ("Client/Content/Paks/Video/ignored.pak", 5),
            ("Client/Saved/Resources/patch/ignored.sig", 6),
        ] {
            let path = root.join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, vec![0; size]).unwrap();
            fs::File::options()
                .write(true)
                .open(path)
                .unwrap()
                .set_times(fs::FileTimes::new().set_modified(timestamp))
                .unwrap();
        }
        assert_eq!(
            fingerprint(&root).unwrap(),
            "4F759B40C5514DAB2071E0B9122B7E95BFE81091606A652AC758ED3FFC20A6EF"
        );
        fs::remove_dir_all(root).unwrap();
    }
    #[test]
    fn runtime_preflight_accepts_new_builds_and_log_encoding_roundtrips() {
        let root = root("preflight");
        fs::create_dir_all(root.join("Client/Binaries/Win64")).unwrap();
        fs::write(root.join("achievements.json"), b"previous export").unwrap();
        assert!(verify(&root).is_err());
        fs::write(root.join("Client/Binaries/Win64/coreclr.dll"), b"new build").unwrap();
        verify(&root).unwrap();
        assert_eq!(
            fs::read(root.join("achievements.json")).unwrap(),
            b"previous export"
        );
        fs::create_dir_all(root.join("Client/Saved/Logs")).unwrap();
        let text = "[2026.12.09-08.00.12:623][C#] 设置当前UID [UID: 10002]";
        for encoded in [false, true] {
            for bom in [false, true] {
                let mut bytes = text.as_bytes().to_vec();
                if encoded {
                    for b in &mut bytes {
                        *b ^= if *b & 1 == 1 { 0xef } else { 0xa5 };
                    }
                }
                if bom {
                    bytes.splice(0..0, [239, 187, 191]);
                }
                fs::write(root.join("Client/Saved/Logs/Client.log"), bytes).unwrap();
                assert_eq!(
                    uid(&log(&root).unwrap(), "2026.12.09-08.00.00:000").unwrap(),
                    "10002"
                );
            }
        }
        fs::remove_dir_all(root).unwrap();
    }
}
