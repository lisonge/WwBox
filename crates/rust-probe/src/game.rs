use anyhow::{Context, Result, ensure};
use sha2::{Digest, Sha256};
use std::{
    fs,
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
};
// 3.8.0 CN and Global have identical PE sections, signed by different publishers.
pub const RUNTIME_HASHES: &[&str] = &[
    "A70D006791E65CD2A1235C966090AA7CB14C7845405C18ED688B14A6A3F662C0",
    "FA76B8742C9A4B0CEE4E8BA90978CDC2459495DD5C8FC46AD4DBC8E2D666DA4E",
];
pub fn ensure_not_running() -> Result<()> {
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
        let mut found = false;
        let mut ok = Process32FirstW(snapshot, &mut entry);
        while ok != 0 {
            let n = entry
                .szExeFile
                .iter()
                .position(|&v| v == 0)
                .unwrap_or(entry.szExeFile.len());
            if String::from_utf16_lossy(&entry.szExeFile[..n])
                .eq_ignore_ascii_case("Client-Win64-Shipping.exe")
            {
                found = true;
                break;
            }
            ok = Process32NextW(snapshot, &mut entry);
        }
        CloseHandle(snapshot);
        ensure!(!found, "game is already running; close it before launch");
    }
    Ok(())
}
pub fn package_type(root: &Path, quality: &str) -> Result<String> {
    let state: serde_json::Value = serde_json::from_slice(&fs::read(
        root.join("Client/Saved/LauncherBridge/PackageState.json"),
    )?)?;
    let value = state["tiers"][quality.to_uppercase()]["packageType"]
        .as_str()
        .context("missing package type; launch once using the official launcher")?;
    ensure!(
        value == "min" || value == "max",
        "unknown package type {value}"
    );
    Ok(value.to_owned())
}
pub fn verify(root: &Path) -> Result<()> {
    let hash = format!(
        "{:X}",
        Sha256::digest(fs::read(root.join("Client/Binaries/Win64/coreclr.dll"))?)
    );
    ensure!(
        RUNTIME_HASHES.contains(&hash.as_str()),
        "unsupported game runtime: {hash}"
    );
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
pub fn synchronized(text: &str, since: &str) -> bool {
    text.lines().any(|l| {
        l.contains("Achievement PhraseBaseData response")
            && l.get(1..24).is_some_and(|t| t >= since)
    })
}
pub fn uid(text: &str, since: &str) -> Result<String> {
    let re = regex::Regex::new(
        r"^\[(\d{4}\.\d{2}\.\d{2}-\d{2}\.\d{2}\.\d{2}:\d{3})\].*\[C#\].*设置当前UID \[UID: ([1-9][0-9]*)\]",
    )?;
    let mut uid = None;
    for line in text.lines() {
        if let Some(c) = re.captures(line)
            && &c[1] >= since
        {
            ensure!(
                uid.as_deref().is_none_or(|v| v == &c[2]),
                "account changed in current game session"
            );
            uid = Some(c[2].to_owned());
        }
    }
    uid.context("no UID in current game session")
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
    fn runtime_mismatch_preserves_export_and_log_encoding_roundtrips() {
        let root = root("preflight");
        fs::create_dir_all(root.join("Client/Binaries/Win64")).unwrap();
        fs::write(
            root.join("Client/Binaries/Win64/coreclr.dll"),
            b"unsupported",
        )
        .unwrap();
        fs::write(root.join("achievements.json"), b"previous export").unwrap();
        assert!(
            verify(&root)
                .unwrap_err()
                .to_string()
                .contains("unsupported game runtime")
        );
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
