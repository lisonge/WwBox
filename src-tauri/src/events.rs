use wuwa_protocol::{DesktopState, UpdateDownload};
#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type, tauri_specta::Event)]
pub struct StateChanged(pub DesktopState);
#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type, tauri_specta::Event)]
pub struct ZoomChanged(pub u32);
#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type, tauri_specta::Event)]
pub struct UpdateDownloadChanged(pub UpdateDownload);
