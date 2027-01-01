//! Credential and build-parameter recovery from the game's own UE logs.
//!
//! The CN official client writes plaintext `Client.log` files under
//! `<game>/Client/Saved/Logs/` containing, per login:
//! `KuroSDK CallbackFunc SDKlogin Callback. LoginCode = 1 LoginToken = <uuid>`
//! `LoginUID = <uid> LoginUserName = U<uid>` plus a `LoginProcedure-LoginRequest`
//! line with the exact protocol build parameters to echo in 103 LoginRequest.
use crate::ClientError;
use std::{
    borrow::Cow,
    fs,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone)]
pub struct GameCredentials {
    pub token: String,
    pub uid: String,
    pub user_name: String,
    /// This machine's device id, recovered from the game's own log
    /// (`getResourcePackageInfo?...&deviceId=...`); the login server sees the
    /// same id the real client sends, never a hardcoded one.
    pub device_id: String,
    pub app_version: String,
    pub launcher_version: String,
    pub resource_version: String,
    pub branch: String,
    pub proto_md5: String,
    pub proto_version: u64,
    pub config_md5: String,
    pub config_version: u64,
    pub seed_md5: String,
    pub fsm_version: u64,
}

impl GameCredentials {
    /// Scan `<root>/Client/Saved/Logs/Client*.log` (newest first) for the newest
    /// SDK login callback and the matching build parameters.
    pub fn from_game_root(root: &Path) -> Option<Self> {
        let logs = root.join("Client").join("Saved").join("Logs");
        let mut candidates: Vec<PathBuf> = fs::read_dir(&logs)
            .ok()?
            .filter_map(|entry| entry.ok().map(|e| e.path()))
            .filter(|path| {
                path.file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with("Client") && name.ends_with(".log"))
            })
            .collect();
        candidates.sort_by_key(|path| std::cmp::Reverse(file_modified(path)));
        for path in candidates {
            // Unreadable or undecodable files (partial writes, permission races)
            // are skipped; an older log still carries a valid credential.
            let Some(content) = read_log(&path) else {
                continue;
            };
            if let Some(found) = parse_log(&content) {
                return Some(found);
            }
        }
        None
    }
}

/// Reads a UE game log. Logs are either plain UTF-8 or TenProtect-obfuscated
/// (`00 54 50` header): every byte XORed with `0xa5` when odd, `0xef` when
/// even — the header itself decodes to the UTF-8 BOM. The game keeps this
/// obfuscated log updated live while running, so credentials are readable
/// without closing the game.
fn read_log(path: &Path) -> Option<String> {
    let bytes = fs::read(path).ok()?;
    decode_log_bytes(&bytes)
}

/// Decodes raw log bytes: plain UTF-8 (BOM-prefixed) or TenProtect-obfuscated
/// (`00 54 50` at offset 0 == the obfuscated BOM, whole file XORed).
pub fn decode_log_bytes(bytes: &[u8]) -> Option<String> {
    let decoded: Cow<'_, [u8]> = if bytes.starts_with(&[0x00, 0x54, 0x50]) {
        Cow::Owned(
            bytes
                .iter()
                .map(|byte| byte ^ if byte & 1 == 1 { 0xa5 } else { 0xef })
                .collect(),
        )
    } else {
        Cow::Borrowed(bytes)
    };
    Some(String::from_utf8_lossy(&decoded).into_owned())
}

fn file_modified(path: &Path) -> std::time::SystemTime {
    fs::metadata(path)
        .and_then(|meta| meta.modified())
        .unwrap_or(std::time::UNIX_EPOCH)
}

/// Deterministic stand-in when the log has no resource URL: a UUIDv5 derived
/// from the machine name and user, so one installation always reports the same
/// id instead of every user sharing a hardcoded one.
fn fallback_device_id() -> String {
    const NAMESPACE: uuid::Uuid = uuid::Uuid::from_bytes([
        0x77, 0x75, 0x77, 0x61, 0x62, 0x6F, 0x78, 0x64, 0x65, 0x76, 0x69, 0x63, 0x65, 0x30, 0x30,
        0x31,
    ]);
    let machine = format!(
        "{}|{}",
        std::env::var("COMPUTERNAME").unwrap_or_default(),
        std::env::var("USERNAME").unwrap_or_default()
    );
    uuid::Uuid::new_v5(&NAMESPACE, machine.as_bytes()).to_string()
}

fn capture(line: &str, key: &str) -> Option<String> {
    let needle = format!("[{key}: ");
    let start = line.find(&needle)? + needle.len();
    let end = line[start..].find(']')? + start;
    Some(line[start..end].to_string())
}

fn capture_u64(line: &str, key: &str) -> Option<u64> {
    capture(line, key).and_then(|v| v.trim().parse().ok())
}

pub fn try_parse(content: &str) -> Option<GameCredentials> {
    parse_log(content)
}

fn parse_log(content: &str) -> Option<GameCredentials> {
    let token_line = content
        .lines()
        .rev()
        .find(|line| line.contains("SDKlogin Callback") && line.contains("LoginToken"))?;
    let token = between(token_line, "LoginToken = ", char::is_whitespace)?;
    let uid = between(token_line, "LoginUID = ", char::is_whitespace)?;
    let user_name = between(token_line, "LoginUserName = ", |c| c.is_whitespace() || c == '[')?;
    if token.is_empty() || uid.is_empty() {
        return None;
    }

    // The request line carries the build parameters; the later
    // "LoginRequest-登录成功" (login succeeded) line shares the prefix but has
    // none, so the request line is matched by its parameter fields.
    let login_line = content
        .lines()
        .rev()
        .find(|line| line.contains("LoginProcedure-LoginRequest") && line.contains("[ProtoMd5: "))?;
    let branch = content
        .lines()
        .rev()
        .find_map(|line| {
            line.find("Branch name string: ")
                .map(|start| line[start + "Branch name string: ".len()..].trim().to_string())
        })?;

    // The device id appears in the hotfix-stage resource URL the SDK builds
    // right after the login callback; fall back to a stable per-machine id.
    let device_id = content
        .lines()
        .rev()
        .find_map(|line| {
            let start = line.find("deviceId=")? + "deviceId=".len();
            let end = start + line[start..].find('&').unwrap_or(line.len() - start);
            let id = &line[start..end];
            (!id.is_empty()).then(|| id.to_string())
        })
        .unwrap_or_else(fallback_device_id);

    Some(GameCredentials {
        token,
        uid,
        user_name,
        device_id,
        app_version: capture(&login_line, "AppVersion")?,
        launcher_version: capture(&login_line, "LauncherVersion")?,
        resource_version: capture(&login_line, "ResourceVersion")?,
        branch,
        proto_md5: capture(&login_line, "ProtoMd5")?,
        proto_version: capture_u64(&login_line, "ProtoVersion")?,
        config_md5: capture(&login_line, "ConfigMd5")?,
        config_version: capture_u64(&login_line, "ConfigVersion")?,
        seed_md5: capture(&login_line, "ProtoSeedMd5")?,
        fsm_version: capture_u64(&login_line, "Proto_FsmVersion")?,
    })
}

fn between(text: &str, marker: &str, terminator: impl Fn(char) -> bool) -> Option<String> {
    let start = text.find(marker)? + marker.len();
    let end = text[start..]
        .find(terminator)
        .map(|offset| start + offset)
        .unwrap_or(text.len());
    Some(text[start..end].trim().to_string())
}

impl GameCredentials {
    /// Resource fingerprint used by the account archive schema.
    pub fn fingerprint(&self) -> String {
        format!(
            "{}/{}/{}",
            self.app_version, self.launcher_version, self.resource_version
        )
    }
}

/// The HTTP login endpoint and request query used by the CN official client.
pub fn api_login(
    credentials: &GameCredentials,
) -> Result<LoginServer, ClientError> {
    let trace_id = uuid::Uuid::new_v4().simple().to_string().to_uppercase();
    let query: String = [
        ("loginType", "1"),
        ("userId", credentials.uid.as_str()),
        ("userName", credentials.user_name.as_str()),
        ("token", credentials.token.as_str()),
        ("userData", "1"),
        ("deviceId", credentials.device_id.as_str()),
        ("loginTraceId", trace_id.as_str()),
    ]
    .map(|(k, v)| format!("{k}={}", urlencode(v)))
    .join("&");
    let url = format!("{}?{query}", crate::session::LOGIN_ENDPOINT);
    let response = reqwest::blocking::Client::builder()
        .user_agent("Mozilla/5.0")
        .build()
        .map_err(|error| ClientError::network(format!("HTTP client init failed: {error}")))?
        .get(&url)
        .header("Accept", "application/json")
        .send()
        .map_err(|error| ClientError::network(format!("/api/login request failed: {error}")))?;
    let body: serde_json::Value = response
        .json()
        .map_err(|error| ClientError::network(format!("/api/login returned invalid JSON: {error}")))?;
    let code = body.get("code").and_then(serde_json::Value::as_i64).unwrap_or(-1);
    if code != 0 {
        return Err(ClientError::credentials(format!(
            "login server rejected the token (code {code})"
        )));
    }
    let token = body
        .get("token")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| ClientError::network("/api/login response missing session token"))?
        .to_string();
    let hosts = body
        .get("tcpHosts")
        .and_then(serde_json::Value::as_array)
        .cloned()
        .unwrap_or_default();
    let mut fallback = None;
    for host in &hosts {
        let (Some(host), Some(port)) = (
            host.get("host").and_then(serde_json::Value::as_str),
            host.get("port").and_then(serde_json::Value::as_u64),
        ) else {
            continue;
        };
        let Some(port) = u16::try_from(port).ok() else {
            continue;
        };
        if !host.contains(':') {
            return Ok(LoginServer {
                host: host.to_string(),
                port,
                session_token: token,
            });
        }
        fallback = Some(LoginServer {
            host: host.to_string(),
            port,
            session_token: token.clone(),
        });
    }
    fallback.ok_or_else(|| ClientError::network("/api/login returned no gateway hosts"))
}

fn urlencode(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    for byte in text.as_bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(*byte as char)
            }
            _ => out.push_str(&format!("%{byte:02X}")),
        }
    }
    out
}

#[derive(Debug, Clone)]
pub struct LoginServer {
    pub host: String,
    pub port: u16,
    pub session_token: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = r#"[2027.01.01-01.45.18:612][  0][GameThread]LogInit: Branch name string: branch_4.0_final
[GameThread]KuroSDKManager: KuroSDK CallbackFunc SDKlogin Callback. LoginCode = 1  LoginToken = 34d7b09d-b0a4-3e77-b82e-330e734b15cb  LoginUID = 534301875  LoginUserName = U544301875A
[GameThread]Sharphereal: Display: [1568][D][Launcher][1.45.59:674] HotFix阶段获取分包Http [http: https://login1-sh.aki-game.com/api/getResourcePackageInfo?loginType=1&userId=534301875&userName=U544301875A&token=34d7b09d-b0a4-3e77-b82e-330e734b15cb&deviceId=36F7A2AD-0FB6-4D3C-B2E6-C4C6E6397799&loginTraceId=1415F111470BCDE1C5380DA56A18F646]
[GameThread]Sharphereal: Display: [C#][1089][Info][Login][TL][144] LoginProcedure-LoginRequest-请求登录 [account: 534301875][token: 00-146e72204cfd667a58346cdf3a16a678-14ee72c2f773bffc-00][AppVersion: 4.0.0][LauncherVersion: 4.0.13][ResourceVersion: 4.0.13][ClientBasicInfo: ClientBasicInfo][ConfigMd5: 76bac073ef589323a0692298f093626c][ConfigVersion: 10115870][ProtoMd5: 47d0432f9385806bb2f714413171a315][ProtoSeedMd5: 0b98205b8e36322fb15800b95e2f3400][ProtoVersion: 9992821][Proto_FsmVersion: 10107151][IsLowMemoryPlatform: False][LoginTraceId: 1415F111470BCDE1C5380DA56A18F646]
[GameThread]Sharphereal: Display: [C#][1109][Info][Login][TL][149] LoginProcedure-LoginRequest-登录成功
"#;

    #[test]
    fn parses_credentials_and_build_parameters() {
        let parsed = parse_log(SAMPLE).expect("parses");
        assert_eq!(parsed.token, "34d7b09d-b0a4-3e77-b82e-330e734b15cb");
        assert_eq!(parsed.uid, "534301875");
        assert_eq!(parsed.user_name, "U544301875A");
        assert_eq!(parsed.device_id, "36F7A2AD-0FB6-4D3C-B2E6-C4C6E6397799");
        assert_eq!(parsed.branch, "branch_4.0_final");
        assert_eq!(parsed.app_version, "4.0.0");
        assert_eq!(parsed.launcher_version, "4.0.13");
        assert_eq!(parsed.resource_version, "4.0.13");
        assert_eq!(parsed.proto_md5, "47d0432f9385806bb2f714413171a315");
        assert_eq!(parsed.proto_version, 9992821);
        assert_eq!(parsed.config_md5, "76bac073ef589323a0692298f093626c");
        assert_eq!(parsed.config_version, 10115870);
        assert_eq!(parsed.seed_md5, "0b98205b8e36322fb15800b95e2f3400");
        assert_eq!(parsed.fsm_version, 10107151);
        assert_eq!(parsed.fingerprint(), "4.0.0/4.0.13/4.0.13");
    }

    #[test]
    fn rejects_log_without_login() {
        assert!(parse_log("Log file open, [2027.01.01]").is_none());
    }

    /// Without the resource URL the device id falls back to a stable
    /// per-machine UUIDv5, so repeated parses agree and never collide with
    /// other installations.
    #[test]
    fn device_id_falls_back_to_a_stable_per_machine_id() {
        let no_url = SAMPLE
            .lines()
            .filter(|line| !line.contains("getResourcePackageInfo"))
            .collect::<Vec<_>>()
            .join("\n");
        let first = parse_log(&no_url).expect("parses").device_id;
        let second = parse_log(&no_url).expect("parses").device_id;
        assert_eq!(first, second);
        assert_ne!(first, "36F7A2AD-0FB6-4D3C-B2E6-C4C6E6397799");
    }

    /// A live game log is TenProtect-obfuscated: the encoder XORs every byte
    /// with `0xa5` when its own value is even, `0xef` when odd, so decoding
    /// (key chosen by ciphertext parity) is the exact inverse. The `\x00TP`
    /// header decodes to the UTF-8 BOM. Recorded from a real running session.
    #[test]
    fn decodes_tenprotect_obfuscated_log() {
        let plain = format!("\u{feff}Log file open, [2027.01.01-19.18.31]\n{SAMPLE}");
        let obfuscated: Vec<u8> = plain
            .as_bytes()
            .iter()
            .map(|byte| byte ^ if byte & 1 == 0 { 0xa5 } else { 0xef })
            .collect();
        let decoded = decode_log_bytes(&obfuscated).expect("decodes");
        assert_eq!(decoded, plain);
        assert_eq!(decoded.as_bytes()[..3], [0xef, 0xbb, 0xbf][..]);

        // Plain logs pass through unchanged.
        assert_eq!(decode_log_bytes(plain.as_bytes()).as_deref(), Some(plain.as_str()));
        // An undecodable file must not abort the log scan: garbage without an
        // SDK login line yields None but stays a per-file failure.
        assert!(parse_log(&decode_log_bytes(&[0xff, 0xfe, 0x00, 0x01]).expect("decodes")).is_none());
    }
}
