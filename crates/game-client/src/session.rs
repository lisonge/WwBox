//! Full capture session: /api/login -> gateway handshake -> login -> enter ->
//! achievements -> push drain -> explore progress.
use crate::frame::{Gateway, MSG_ENTER_GAME, MSG_HEARTBEAT, MSG_PROTO_KEY_REQUEST};use crate::loginfo::{GameCredentials, api_login};
use crate::pb::{Message, Value, cat, f_bytes, f_str, f_varint};
use crate::{ClientError, crypto};
use std::time::{Duration, Instant};
use wuwa_protocol::{
    AchievementProgress, AreaExplore, ChestCount, ChestSlot, ExploreItem, NetworkCapture,
    ServerGroupState,
};

pub const LOGIN_ENDPOINT: &str = "https://login1-sh.aki-game.com/api/login";
/// Country ids are probed 1..=64; the server maps requested area ids to countries.
const EXPLORE_AREA_IDS: u32 = 64;
/// The real client heartbeats every 7 s for the whole play session; the capture
/// mirrors that rhythm over a bounded hold window (see HOLD_SECS_RANGE).
const HEARTBEAT_SECS: f64 = 7.0;
/// How long the session stays alive after the data requests, heartbeating like
/// an idle client. Randomized so repeated captures do not share one shape.
/// Short sessions are a real, common pattern ("logged in, glanced at the main
/// menu, quit"), so the window only guarantees at least one 7 s heartbeat.
const HOLD_SECS_RANGE: (f64, f64) = (8.0, 30.0);
/// Small startup delays (seconds) between RPCs, jittered per capture.
const GAP_KEY_LOGIN: (f64, f64) = (0.15, 0.5);
const GAP_LOGIN_ENTER: (f64, f64) = (0.15, 0.5);
const GAP_ENTER_ACHIEVEMENT: (f64, f64) = (1.0, 4.0);
const GAP_ACHIEVEMENT_EXPLORE: (f64, f64) = (2.0, 8.0);
const TIMEOUT: Duration = Duration::from_secs(8);

pub fn run(credentials: &GameCredentials) -> Result<NetworkCapture, ClientError> {
    let login = api_login(credentials)?;
    let mut gateway = Gateway::connect(&login.host, login.port, TIMEOUT)
        .map_err(|error| ClientError::network(format!("gateway connect failed: {error}")))?;

    // ---- 111/112: RSA unwrap of the session AES key
    let trace_id = uuid::Uuid::new_v4().simple().to_string().to_uppercase();
    let key_request = cat(&[&f_varint(1, 1), &f_str(2, &trace_id)]);
    let key_response = gateway
        .send(MSG_PROTO_KEY_REQUEST, &key_request)
        .map_err(|error| ClientError::network(format!("proto key exchange failed: {error}")))?;
    let key_message = Message::parse(&key_response.plain)
        .ok_or_else(|| ClientError::network("112 ProtoKeyResponse is not valid protobuf"))?;
    let code = key_message.varint(1, 0);
    if code != 0 {
        return Err(ClientError::network(format!(
            "proto key exchange rejected (code {code})"
        )));
    }
    let key_type = key_message.varint(2, 0);
    match key_type {
        2 => {
            let blob = key_message
                .bytes(3)
                .ok_or_else(|| ClientError::network("112 response missing key blob"))?;
            let key = crypto::rsa_priv_decrypt(blob)
                .and_then(|key| <[u8; 32]>::try_from(key.as_slice()).ok())
                .ok_or_else(|| ClientError::network("RSA key unwrap failed"))?;
            gateway.aes_key = Some(key);
        }
        0 => gateway.aes_key = None,
        other => {
            return Err(ClientError::network(format!(
                "unknown key type {other} in 112 response"
            )))
        }
    }

    // ---- 103: login, 105: enter game (pacing mimics the real startup burst)
    let mut rng = Rng::new();
    pause(rng.range(GAP_KEY_LOGIN.0, GAP_KEY_LOGIN.1));
    let login_request = build_login_request(credentials, &login.session_token, &trace_id);
    let login_response = gateway
        .send(103, &login_request)
        .map_err(|error| ClientError::network(format!("login request failed: {error}")))?;
    let login_message = Message::parse(&login_response.plain)
        .ok_or_else(|| ClientError::network("103 LoginResponse is not valid protobuf"))?;
    if login_message.varint(1, 0) != 0 {
        return Err(ClientError::network(format!(
            "gateway login failed (code {})",
            login_message.varint(1, 0)
        )));
    }

    pause(rng.range(GAP_LOGIN_ENTER.0, GAP_LOGIN_ENTER.1));
    let enter_response = gateway
        .send(MSG_ENTER_GAME, &build_enter_game_request())
        .map_err(|error| ClientError::network(format!("enter game failed: {error}")))?;
    let enter_message = Message::parse(&enter_response.plain)
        .ok_or_else(|| ClientError::network("105 EnterGameResponse is not valid protobuf"))?;
    if enter_message.varint(1, 0) != 0 {
        return Err(ClientError::network(format!(
            "enter game rejected (code {})",
            enter_message.varint(1, 0)
        )));
    }

    // ---- 23333: achievement info, then 17916 explore progress after a settle
    pause(rng.range(GAP_ENTER_ACHIEVEMENT.0, GAP_ENTER_ACHIEVEMENT.1));
    let achievement_response = gateway
        .send(23333, b"")
        .map_err(|error| ClientError::network(format!("achievement request failed: {error}")))?;
    pause(rng.range(GAP_ACHIEVEMENT_EXPLORE.0, GAP_ACHIEVEMENT_EXPLORE.1));
    let explore_request: Vec<u8> = (1..=EXPLORE_AREA_IDS)
        .flat_map(|area| f_varint(7, u64::from(area)))
        .collect();
    let explore_response = gateway
        .send(17916, &explore_request)
        .map_err(|error| ClientError::network(format!("explore request failed: {error}")))?;

    // ---- hold: heartbeat every 7 s and drain pushes (chest counts/slots,
    // sun spirits) for a randomized window, like an idle client before quit
    //
    // Session end = plain connection drop (FIN via TcpStream Drop), no logout
    // RPC. Verified against a real client on 2027-01-02: closing the window
    // (native WM_CLOSE) shows no logout request in the protocol log either —
    // the client just tears the transport down (`KCP: Disconnect`) during
    // engine exit, and the ~10 s process linger afterwards is engine cleanup,
    // not protocol shutdown.
    let hold = rng.range(HOLD_SECS_RANGE.0, HOLD_SECS_RANGE.1);
    let started = Instant::now();
    let mut next_heartbeat = HEARTBEAT_SECS;
    while !gateway.closed {
        gateway.drain(0.5);
        let elapsed = started.elapsed().as_secs_f64();
        if elapsed >= next_heartbeat {
            // A dead heartbeat is not fatal: the next one retries in 7 s.
            let _ = gateway.send(MSG_HEARTBEAT, b"");
            next_heartbeat += HEARTBEAT_SECS;
        }
        if elapsed >= hold {
            break;
        }
    }

    let extract = extract_achievements(&achievement_response.plain)
        .map_err(|error| ClientError::network(format!("achievement decode failed: {error}")))?;
    // Prefer the in-game role identity from BasicInfoNotify; the SDK account
    // id is only a fallback for servers that never push it.
    let (uid, user_name) = match extract_role_identity(&gateway.pushes) {
        Some((uid, name)) => {
            let user_name = if name.is_empty() {
                credentials.user_name.clone()
            } else {
                name
            };
            (uid, user_name)
        }
        None => (credentials.uid.clone(), credentials.user_name.clone()),
    };

    Ok(NetworkCapture {
        uid,
        user_name,
        captured_at: chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
        resource_fingerprint: credentials.fingerprint(),
        finish_count: extract.finish_count,
        star_count: extract.star_count,
        groups: extract.groups,
        achievements: extract.achievements,
        chest_counts: extract_chest_counts(&gateway.pushes),
        chest_slots: extract_chest_slots(&gateway.pushes),
        explore: extract_explore(&explore_response.plain),
    })
}

struct AchievementExtract {
    finish_count: u32,
    star_count: u32,
    groups: Vec<ServerGroupState>,
    achievements: Vec<AchievementProgress>,
}

/// BasicInfoNotify (29229): field 7 is the in-game role UID — the id the
/// player actually sees — and field 13[7].4 is the role name. The SDK
/// LoginUID recovered from the logs is only the account id and differs from
/// the role UID, so the capture identity comes from this push when present.
fn extract_role_identity(pushes: &[crate::frame::Frame]) -> Option<(String, String)> {
    for push in pushes.iter().filter(|frame| frame.msg == 29229) {
        let Some(message) = Message::parse(&push.plain) else {
            continue;
        };
        let uid = message.varint(7, 0);
        if uid == 0 {
            continue;
        }
        let name = message
            .all(13)
            .iter()
            .filter_map(|value| match value {
                Value::Bytes(raw) => Message::parse(raw),
                _ => None,
            })
            .find(|entry| entry.varint(1, 0) == 7)
            .and_then(|entry| entry.string(4))
            .unwrap_or_default();
        return Some((uid.to_string(), name));
    }
    None
}

/// AchievementInfoResponse (22380): 3=FinishCount, 4=repeated group
/// `{1=GroupEntry{1=Id,2=FinishTime,3=IsReceive}, 2=repeated Entry{1=Id,
/// 2=FinishTime,3=IsReceive,4=Progress}}`, 8=StarCount.
fn extract_achievements(plain: &[u8]) -> Result<AchievementExtract, String> {
    let root = Message::parse(plain).ok_or("not valid protobuf")?;
    let mut groups = Vec::new();
    let mut achievements = Vec::new();
    for group_value in root.all(4) {
        let Value::Bytes(group_raw) = group_value else { continue };
        let Some(group) = Message::parse(group_raw) else {
            continue;
        };
        let group_entry = group.sub(1).unwrap_or_default();
        for entry_value in group.all(2) {
            let Value::Bytes(entry_raw) = entry_value else { continue };
            let Some(entry) = Message::parse(entry_raw) else {
                continue;
            };
            achievements.push(AchievementProgress {
                id: entry.varint(1, 0) as u32,
                finish_time: entry.varint(2, 0) as u32,
                is_receive: entry.varint(3, 0) != 0,
                progress: entry.varint(4, 0) as u32,
            });
        }
        groups.push(ServerGroupState {
            id: group_entry.varint(1, 0) as u32,
            finish_time: group_entry.varint(2, 0) as u32,
            is_receive: group_entry.varint(3, 0) != 0,
        });
    }
    Ok(AchievementExtract {
        finish_count: root.varint(3, 0) as u32,
        star_count: root.varint(8, 0) as u32,
        groups,
        achievements,
    })
}

/// TreasureChestCountNotify (29847), field 6: repeated `{1=TargetType,
/// 2=TargetId, 3=StatType, 4=CurrentCount, 5=TotalCount}`.
fn extract_chest_counts(pushes: &[crate::frame::Frame]) -> Vec<ChestCount> {
    let mut counts = Vec::new();
    for push in pushes.iter().filter(|frame| frame.msg == 29847) {
        let Some(message) = Message::parse(&push.plain) else {
            continue;
        };
        for raw in message.all(6) {
            let Value::Bytes(raw) = raw else { continue };
            let Some(entry) = Message::parse(raw) else { continue };
            counts.push(ChestCount {
                target_type: entry.varint(1, 0) as u32,
                target_id: entry.varint(2, 0) as u32,
                stat_type: entry.varint(3, 0) as u32,
                current: entry.varint(4, 0) as u32,
                total: entry.varint(5, 0) as u32,
            });
        }
    }
    counts
}

/// TreasureBoxSlotAllInfoNotify (23310), field 8: repeated holders whose
/// subfields are repeated `{1=DetectionSlotId, 2=MarkId}`.
fn extract_chest_slots(pushes: &[crate::frame::Frame]) -> Vec<ChestSlot> {
    let mut slots = Vec::new();
    for push in pushes.iter().filter(|frame| frame.msg == 23310) {
        let Some(message) = Message::parse(&push.plain) else {
            continue;
        };
        for holder_value in message.all(8) {
            let Value::Bytes(holder_raw) = holder_value else { continue };
            let Some(holder) = Message::parse(holder_raw) else { continue };
            for (field, value) in holder.all_fields() {
                let Value::Bytes(value) = value else { continue };
                let Some(slot) = Message::parse(value) else { continue };
                slots.push(ChestSlot {
                    field,
                    slot_id: slot.varint(1, 0) as u32,
                    mark_id: slot.varint(2, 0) as u32,
                });
            }
        }
    }
    slots
}

/// ExploreProgressResponse (17916), field 2: repeated AreaExploreInfo
/// `{1=AreaId, 2=repeated OneExploreItem{1=ProgressId,2=Percent,3=CurCount,
/// 4=TotalCount,5=UnLock}, 3=ExplorePercent}`.
fn extract_explore(plain: &[u8]) -> Vec<AreaExplore> {
    let Some(message) = Message::parse(plain) else {
        return Vec::new();
    };
    let mut areas = Vec::new();
    for area_value in message.all(2) {
        let Value::Bytes(area_raw) = area_value else { continue };
        let Some(area) = Message::parse(area_raw) else { continue };
        let items = area
            .all(2)
            .iter()
            .filter_map(|raw| match raw {
                Value::Bytes(raw) => Message::parse(raw).map(|item| ExploreItem {
                    id: item.varint(1, 0) as u32,
                    percent: item.varint(2, 0) as u32,
                    current: item.varint(3, 0) as u32,
                    total: item.varint(4, 0) as u32,
                    unlock: item.varint(5, 0) != 0,
                }),
                _ => None,
            })
            .collect();
        areas.push(AreaExplore {
            area_id: area.varint(1, 0) as u32,
            percent: area.varint(3, 0) as u32,
            items,
        });
    }
    areas
}

/// LoginRequest (103), mirroring what the PC C# client fills in
/// LoginController.cs; the build parameters come from the game log.
pub fn build_login_request(
    credentials: &GameCredentials,
    session_token: &str,
    trace_id: &str,
) -> Vec<u8> {
    let basic = cat(&[
        &f_str(1, "Windows"),            // Platform
        &f_str(2, &credentials.device_id), // DeviceId
        &f_varint(3, 0),                 // NetStatus
        &f_str(4, "PC"),                 // Model
        &f_str(5, "x86_64"),             // CPU
        &f_varint(6, 0),                 // DeviceLevel
        &f_varint(7, 0),                 // Language
        &f_str(13, "Windows"),           // OS
        &f_str(19, &credentials.launcher_version), // ClientVersion
        &f_str(20, "Windows 10"),        // OSVersion
    ]);
    let dev_check = cat(&[
        &f_varint(1, credentials.proto_version), // ProtoVersion
        &f_str(2, &credentials.proto_md5),       // ProtoMd5
        &f_varint(3, credentials.config_version), // ConfigVersion
        &f_str(4, &credentials.config_md5),      // ConfigMd5
        &f_str(5, &credentials.branch),          // BranchName
        &f_str(6, &credentials.seed_md5),        // ProtoSeedMd5
    ]);
    let ace = cat(&[&f_varint(2, 0), &f_varint(3, 0)]); // IsRoot=false, IsSimulator=false

    cat(&[
        &f_str(2, &credentials.uid),           // Account
        &f_str(3, trace_id),                   // LoginTraceId
        &f_str(4, session_token),              // Token (session token from /api/login)
        &f_str(5, &credentials.app_version),   // AppVersion
        &f_str(6, &credentials.launcher_version), // LauncherVersion
        &f_str(7, &credentials.resource_version), // ResourceVersion
        &f_bytes(8, &basic),                   // ClientBasicInfo
        &f_bytes(9, &dev_check),               // DevLoginCheckData
        &f_bytes(11, &ace),                    // AceBlackProductAccountInfo
        &f_varint(12, 0),                      // PushIsOpen=false
        &f_varint(19, credentials.fsm_version), // FsmVersion
        &f_varint(21, 1),                      // QuestResourceState=1
        &f_varint(22, 0),                      // IsLowMemoryPlatform=false
        &f_varint(23, 0),                      // SwitchState=0
    ])
}

/// EnterGameRequest (105): SingleInstanceId=LocalStorage SingleMapId(8),
/// Mode=PlayLocationDefaultPlayerStart(1), Pos=all-zero vector.
fn build_enter_game_request() -> Vec<u8> {
    cat(&[&f_varint(1, 8), &f_varint(3, 1), &f_bytes(4, b"")])
}

/// Splitmix64 PRNG seeded from random UUIDs — enough entropy for pacing jitter.
struct Rng(u64);

impl Rng {
    fn new() -> Self {
        let mix = |bytes: &[u8]| u64::from_le_bytes(bytes[..8].try_into().expect("8 bytes"));
        let a = uuid::Uuid::new_v4();
        let b = uuid::Uuid::new_v4();
        Self(mix(a.as_bytes()) ^ mix(b.as_bytes()))
    }

    fn range(&mut self, lo: f64, hi: f64) -> f64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        let unit = (z ^ (z >> 31)) >> 11;
        lo + (unit as f64 / (1u64 << 53) as f64) * (hi - lo)
    }
}

fn pause(seconds: f64) {
    std::thread::sleep(Duration::from_secs_f64(seconds));
}
