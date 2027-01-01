use serde::{Deserialize, Serialize};
use specta::Type;
use std::collections::BTreeMap;

pub const PROTOCOL_MAJOR: u32 = 3;
macro_rules! wire_enum {
    ($name:ident { $($variant:ident => $wire:literal),+ $(,)? }) => {
        #[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize, Type)]
        pub enum $name { $(#[serde(rename = $wire)] $variant),+ }
        impl $name { pub fn as_str(self) -> &'static str { match self { $(Self::$variant => $wire),+ } } }
    };
}
wire_enum!(GameChannel {
    Official=>"official", WeGame=>"wegame", Bilibili=>"bilibili",
    Global=>"global", GlobalOfficial=>"globalOfficial", GlobalSteam=>"globalSteam",
    GlobalEpic=>"globalEpic", Unknown=>"unknown"
});
wire_enum!(ResourceTier { Sd=>"sd", Hd=>"hd", Uhd=>"uhd" });
wire_enum!(Quality { Auto=>"auto", Sd=>"sd", Hd=>"hd", Uhd=>"uhd" });
wire_enum!(Language { Auto=>"auto", ZhCn=>"zh-CN", ZhTw=>"zh-TW", En=>"en", Ja=>"ja", Ko=>"ko", De=>"de", Es=>"es", Fr=>"fr", Pt=>"pt", Th=>"th" });
wire_enum!(Theme { Auto=>"auto", Light=>"light", Dark=>"dark" });
wire_enum!(ZoomDirection { In=>"in", Out=>"out", Reset=>"reset" });
wire_enum!(CaptureResult { Sd=>"sd", Hd=>"hd", Uhd=>"uhd", QualityRequired=>"qualityRequired" });
wire_enum!(CaptureProgram { Game=>"game", Launcher=>"launcher", WeGame=>"wegame" });
wire_enum!(CollectionStage { WeGamePreparing=>"wegamePreparing", WeGameDownloading=>"wegameDownloading", WeGameLinking=>"wegameLinking", Preparing=>"preparing", Starting=>"starting", Login=>"login", Reading=>"reading", Closing=>"closing", Stopping=>"stopping", GameExited=>"gameExited", CloseFailed=>"closeFailed", Failed=>"failed", Ready=>"ready", Completed=>"completed", Cancelled=>"cancelled", SdkReady=>"sdkReady" });
wire_enum!(SdkPhase { Checking=>"checking", Failed=>"failed", Stopping=>"stopping", Missing=>"missing", Outdated=>"outdated", Ready=>"ready", Downloading=>"downloading", Preparing=>"preparing", Incompatible=>"incompatible", NotApplicable=>"notApplicable" });
wire_enum!(FrontendPhase { Idle=>"idle", Checking=>"checking", Downloading=>"downloading", Ready=>"ready", Current=>"current", Failed=>"failed" });
wire_enum!(FrontendFailure { NativeUpgradeRequired=>"nativeUpgradeRequired", UpdateNotConfigured=>"updateNotConfigured", CheckFailed=>"checkFailed" });
wire_enum!(DownloadFailure { IntegrityFailed=>"integrityFailed", SaveFailed=>"saveFailed", DownloadFailed=>"downloadFailed" });
wire_enum!(ErrorCode { Busy=>"busy", InvalidGamePath=>"invalidGamePath", GameRunning=>"gameRunning", InvalidSettings=>"invalidSettings", TooLarge=>"tooLarge", InvalidRequest=>"invalidRequest", NativeInstallDisabled=>"nativeInstallDisabled", Internal=>"internal" });

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HostError {
    pub code: ErrorCode,
    pub diagnostic: Option<String>,
}
impl HostError {
    pub fn new(code: ErrorCode) -> Self {
        Self {
            code,
            diagnostic: None,
        }
    }
}
impl std::fmt::Display for HostError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.code.as_str())
    }
}
impl std::error::Error for HostError {}

#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HostInfo {
    pub native_version: String,
    pub protocol_major: u32,
    pub capabilities: BTreeMap<String, u32>,
    pub frontend_version: String,
    pub updates_configured: bool,
    pub native_install_allowed: bool,
    pub system_language: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DesktopSettings {
    pub game_path: String,
    pub language: Language,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub quality: Option<Quality>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub theme: Option<Theme>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameSettingsRequest {
    pub game_path: String,
    pub quality: Quality,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesRequest {
    pub language: Language,
    pub theme: Theme,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct ThemeRequest {
    pub dark: bool,
    #[serde(default)]
    pub auto: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct ZoomRequest {
    pub direction: ZoomDirection,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GamePathRequest {
    pub game_path: String,
}
/// A discovered local game installation and its distribution channel.
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameInstall {
    pub path: String,
    pub channel: GameChannel,
}
#[derive(Clone, Debug, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameQualityRequest {
    pub game_path: String,
    #[serde(default)]
    pub check_running: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct VersionRequest {
    pub version: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadRequest {
    pub version: String,
    pub attempt_id: String,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct GameQuality {
    pub channel: GameChannel,
    pub selected: Option<ResourceTier>,
    pub local_tiers: Vec<ResourceTier>,
    pub wegame: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub running_programs: Vec<CaptureProgram>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub uid: String,
    pub exported_at: String,
    pub completed_count: u32,
    pub total_count: u32,
    #[serde(default)]
    pub star_count: Option<u32>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CollectionDiagnostic {
    pub id: String,
    pub code: String,
    pub phase: String,
    pub directory: Option<String>,
    pub detail: String,
    pub field: Option<String>,
    pub attempts: Option<u32>,
    pub native_error_code: Option<i32>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct SdkStatus {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed_bytes: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub available_version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub installed: Option<bool>,
    pub status: SdkPhase,
    pub received: f64,
    pub total: f64,
}
impl SdkStatus {
    pub fn progress(status: SdkPhase, received: u64, total: u64) -> Self {
        Self {
            status,
            received: received as f64,
            total: total as f64,
            installed: None,
            installed_bytes: None,
            installed_version: None,
            available_version: None,
        }
    }
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct CaptureReceipt {
    pub uid: String,
    pub achievements: bool,
    pub quests: bool,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct DesktopState {
    pub stage: CollectionStage,
    pub busy: bool,
    pub error: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub history: Option<Vec<HistoryEntry>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub capture_result: Option<CaptureReceipt>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sdk_status: Option<SdkStatus>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub collection_diagnostic: Option<CollectionDiagnostic>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(rename_all = "camelCase")]
pub struct FrontendStatus {
    pub status: FrontendPhase,
    pub current_version: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub version: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<FrontendFailure>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub received: Option<f64>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(untagged)]
pub enum UpdateNotes {
    Text(String),
    Localized(BTreeMap<String, String>),
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct UpdateHistoryEntry {
    pub version: String,
    pub notes: UpdateNotes,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
pub struct UpdateOffer {
    pub version: String,
    pub notes: UpdateNotes,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub history: Vec<UpdateHistoryEntry>,
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateCheck {
    Checked {
        release: Option<UpdateOffer>,
    },
    ManifestMissing,
    NetworkError,
    CheckTimeout,
    InvalidManifest,
    UpdateNotConfigured,
    HttpError {
        #[serde(rename = "httpStatus")]
        http_status: u16,
    },
}
#[derive(Clone, Debug, Serialize, Deserialize, Type)]
#[serde(tag = "status", rename_all = "camelCase")]
pub enum UpdateDownload {
    Downloading {
        #[serde(rename = "attemptId")]
        attempt_id: String,
        received: f64,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        total: Option<f64>,
    },
    Ready {
        #[serde(rename = "attemptId")]
        attempt_id: String,
        received: f64,
    },
    Cancelled {
        #[serde(rename = "attemptId")]
        attempt_id: String,
        received: f64,
    },
    Failed {
        #[serde(rename = "attemptId")]
        attempt_id: String,
        received: f64,
        failure: DownloadFailure,
    },
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::{from_value, json, to_value};

    #[test]
    fn command_inputs_reject_missing_fields_wrong_types_and_unknown_enums() {
        assert!(from_value::<GamePathRequest>(json!({})).is_err());
        assert!(from_value::<GamePathRequest>(json!({"gamePath": 123})).is_err());
        assert!(from_value::<ZoomRequest>(json!({"direction":"larger"})).is_err());
        assert!(
            from_value::<PreferencesRequest>(json!({"language":"invalid","theme":"auto"})).is_err()
        );
        assert!(
            from_value::<DesktopSettings>(json!({"gamePath":"x","language":"en","quality":"sd"}))
                .is_ok()
        );
    }

    #[test]
    fn errors_and_tagged_events_have_stable_wire_shapes() {
        assert_eq!(
            to_value(HostError::new(ErrorCode::Busy)).unwrap(),
            json!({"code":"busy","diagnostic":null})
        );
        let value =
            json!({"status":"failed","attemptId":"a","received":12,"failure":"integrityFailed"});
        let event: UpdateDownload = from_value(value.clone()).unwrap();
        let encoded = to_value(event).unwrap();
        assert_eq!(encoded["status"], value["status"]);
        assert_eq!(encoded["attemptId"], "a");
        assert_eq!(encoded["failure"], "integrityFailed");
        assert!(
            from_value::<UpdateDownload>(json!({"status":"failed","attemptId":"a","received":12}))
                .is_err()
        );
    }
}
