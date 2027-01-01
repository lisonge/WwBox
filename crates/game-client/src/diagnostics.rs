//! International (global) client diagnostics collection.
//!
//! Global captures are not supported yet. When a user with a global install
//! presses capture, we salvage the international client's login-related log
//! lines into our own diagnostics file so a later release can be tuned
//! against real data — nobody has to install the global client just to
//! reverse-engineer it.
//!
//! The global client writes the same UE `Client*.log` format as the CN
//! client (plain UTF-8 or TenProtect-obfuscated, see [`loginfo`]), so the
//! decoder is reused as-is. All secret values (LoginToken, session tokens,
//! device ids) are redacted before anything leaves the module: only the
//! structure (field names, value shapes and lengths) is preserved.

use crate::loginfo::decode_log_bytes;
use std::{fs, path::Path};

/// Log line keywords worth keeping for global-support reverse engineering,
/// in report order. Each pattern contributes at most [`MAX_PER_PATTERN`]
/// lines so a chatty keyword cannot flood the report.
const PATTERNS: [&str; 10] = [
    "SDKlogin",               // SDK credential callback (token/uid/user name)
    "LoginRequest",           // build parameters echoed in 103 LoginRequest
    "Branch name string",     // build branch
    "getResourcePackageInfo", // resource/device id URL
    "api/login",              // login endpoint
    "登录http",                // login http request/response with session + gateway
    "gateway",                // gateway endpoints
    "Gateway",
    "KCP",                    // transport endpoints / disconnects
    "LogInit: Version",       // engine + build versions
];

const MAX_PER_PATTERN: usize = 4;
const MAX_FILES: usize = 2;

/// Collects a redacted diagnostics report from `<root>/Client/Saved/Logs/Client*.log`.
pub fn collect_global(game_root: &Path) -> Result<String, std::io::Error> {
    let logs = game_root.join("Client").join("Saved").join("Logs");
    let mut candidates: Vec<_> = fs::read_dir(&logs)?
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("Client") && name.ends_with(".log"))
        })
        .collect();
    candidates.sort_by_key(|path| {
        std::cmp::Reverse(
            fs::metadata(path)
                .and_then(|meta| meta.modified())
                .unwrap_or(std::time::SystemTime::UNIX_EPOCH),
        )
    });
    candidates.truncate(MAX_FILES);
    if candidates.is_empty() {
        return Err(std::io::Error::new(
            std::io::ErrorKind::NotFound,
            format!("no Client*.log under {}", logs.display()),
        ));
    }

    let mut report = String::new();
    for path in candidates {
        report.push_str(&format!("---- {} ----\n", path.file_name().unwrap_or_default().to_string_lossy()));
        match fs::read(&path) {
            Ok(bytes) => match decode_log_bytes(&bytes) {
                Some(content) => report.push_str(&extract(&content)),
                None => report.push_str("[log is not decodable]\n"),
            },
            Err(error) => report.push_str(&format!("[unreadable: {error}]\n")),
        }
    }
    Ok(report)
}

/// Extracts the interesting lines from one decoded log, redacting secrets.
fn extract(content: &str) -> String {
    let mut report = String::new();
    for pattern in PATTERNS {
        let mut kept: Vec<&str> = Vec::new();
        for line in content.lines() {
            if line.contains(pattern) && !kept.contains(&line) {
                kept.push(line);
                if kept.len() >= MAX_PER_PATTERN {
                    break;
                }
            }
        }
        for line in kept {
            report.push_str(&redact(line));
            report.push('\n');
        }
    }
    report
}

/// Masks secret values: everything after a `token`/`deviceId` assignment up
/// to the next separator. The first characters plus the length stay visible
/// so the value shape (uuid, hex, `C|`-prefixed channel id) is preserved.
fn redact(line: &str) -> String {
    let mut redacted = String::with_capacity(line.len());
    let mut rest = line;
    while let Some(position) = rest.find("oken") {
        let (before, after) = rest.split_at(position);
        redacted.push_str(before);
        // `after` starts at "oken"; skip the rest of the keyword plus separators
        let mut cursor = 0;
        let bytes = after.as_bytes();
        while cursor < bytes.len() && (bytes[cursor].is_ascii_alphanumeric() || bytes[cursor] == b'_') {
            cursor += 1;
        }
        while cursor < bytes.len() && matches!(bytes[cursor], b' ' | b'=' | b':' | b'"') {
            cursor += 1;
        }
        let value: &str = after[cursor..]
            .split(|c: char| matches!(c, ']' | ' ' | '"' | '\t'))
            .next()
            .unwrap_or("");
        if value.len() > 6 {
            redacted.push_str(&mask(value));
            rest = &after[cursor + value.len()..];
        } else {
            redacted.push_str(&after[..cursor]);
            rest = &after[cursor..];
        }
    }
    redacted.push_str(rest);
    redact_device_id(&redacted)
}

fn mask(value: &str) -> String {
    format!("{}…(len {})", &value[..4], value.len())
}

/// Device ids are machine identifiers; only the shape stays visible.
fn redact_device_id(line: &str) -> String {
    match line.find("deviceId=") {
        Some(position) if line.len() - position > 20 => {
            let start = position + "deviceId=".len();
            let end = line[start..]
                .find(|c: char| c == '&' || c == ' ' || c == ']')
                .map(|offset| start + offset)
                .unwrap_or(line.len());
            if end - start > 8 {
                let (before, rest) = (&line[..start], &line[start..]);
                let (value, after) = rest.split_at(end - start);
                format!("{before}{}…{}", &value[..8], after)
            } else {
                line.to_string()
            }
        }
        _ => line.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const GLOBAL_SAMPLE: &str = r#"[2027.01.02-10.00.00:000][  0]LogInit: Version: 4.0.0-4.0.13+branch_4.0_final
[2027.01.02-10.00.01:000][ 12]KuroSDKManager: KuroSDK CallbackFunc SDKlogin Callback. LoginCode = 1  LoginToken = 8f3c1a2b-4d5e-4f60-a1b2-c3d4e5f60718  LoginUID = 998877665  LoginUserName = C|577765363A
[2027.01.02-10.00.02:000][ 30]Sharphereal: Display: LoginProcedure-LoginRequest-请求登录 [account: 998877665][token: 00-1a2b3c4d5e6f7a8b9c0d1e2f3a4b5c6d-1a2b3c4d5e6f7a8b-00][AppVersion: 4.0.0][LauncherVersion: 4.0.13][ProtoVersion: 9992821][LoginTraceId: 5F2A111470BCDE1C5380DA56A18F646]
[2027.01.02-10.00.02:000][ 31]Sharphereal: Display: 登录http请求返回 [Ip: gw.kuroglobal.com][Port: 12000][token: 9f8e7d6c5b4a3210fedcba9876543210]
[2027.01.02-10.00.03:000][ 40]Sharphereal: getResourcePackageInfo?branch=branch_4.0_final&deviceId=00112233-4455-6677-8899-AABBCCDDEEFF&sdkVersion=1
[2027.01.02-10.00.04:000][ 50]LogKuroKcpClient: KCP: Connect 203.0.113.7:12000
"#;

    #[test]
    fn extracts_patterns_and_redacts_secrets() {
        let report = extract(GLOBAL_SAMPLE);
        assert!(report.contains("SDKlogin"));
        assert!(report.contains("LoginRequest"));
        assert!(report.contains("登录http"));
        assert!(report.contains("KCP: Connect"));
        assert!(report.contains("gw.kuroglobal.com"));
        // token masked but shape preserved
        assert!(report.contains("8f3c…(len 36)"));
        assert!(!report.contains("8f3c1a2b-4d5e"));
        assert!(report.contains("00-1…(len 55)"));
        assert!(report.contains("9f8e…(len 32)"));
        // device id truncated
        assert!(report.contains("deviceId=00112233…"));
        assert!(!report.contains("4455-6677"));
        // account ids and build parameters stay intact (needed for structure)
        assert!(report.contains("LoginUID = 998877665"));
        assert!(report.contains("ProtoVersion: 9992821"));
    }

    #[test]
    fn redact_keeps_short_values() {
        assert_eq!(redact("[token: 1a2b]"), "[token: 1a2b]");
    }
}
