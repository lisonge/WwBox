//! Diagnoses per-log-file credential parsing. Manual tool.
//! Usage: cargo run -p wuwa-game-client --example diag -- <game exe or dir>
use std::path::PathBuf;

fn main() {
    let path = std::path::PathBuf::from(
        std::env::args().nth(1).expect("usage: diag <game exe or dir>"),
    );
    let root = path.parent().unwrap_or(&path);
    let logs = root.join("Client").join("Saved").join("Logs");
    let mut candidates: Vec<PathBuf> = std::fs::read_dir(&logs)
        .expect("read logs dir")
        .filter_map(|entry| entry.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name().and_then(|n| n.to_str()).is_some_and(|n| {
                n.starts_with("Client") && n.ends_with(".log")
            })
        })
        .collect();
    candidates.sort_by_key(|p| std::cmp::Reverse(std::fs::metadata(p).and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH)));
    for path in candidates {
        let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("?");
        let bytes = match std::fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) => {
                println!("{name}: READ ERR {error}");
                continue;
            }
        };
        let raw_head: Vec<u8> = bytes.iter().take(3).copied().collect();
        let Some(content) = wuwa_game_client::decode_log_bytes(&bytes) else {
            println!("{name}: DECODE ERR (head {raw_head:02x?})");
            continue;
        };
        let lines = content.lines().count();
        let has_sdk = content.contains("SDKlogin Callback");
        let has_login = content.contains("LoginProcedure-LoginRequest");
        let has_branch = content.contains("Branch name string: ");
        let parsed = wuwa_game_client::try_parse(&content);
        println!(
            "{name}: {lines} lines head={raw_head:02x?} sdk={has_sdk} login={has_login} branch={has_branch} parse={}",
            parsed.as_ref().map(|_| "OK").unwrap_or("NONE"),
        );
        if let Some(cred) = parsed {
            println!("    token={} uid={} branch={}", cred.token, cred.uid, cred.branch);
        }
    }
}
