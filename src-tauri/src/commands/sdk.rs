use crate::capture_client;
use std::path::PathBuf;
use wuwa_protocol::*;

#[tauri::command]
#[specta::specta]
pub async fn sdk_has_files(window: tauri::WebviewWindow) -> Result<bool, HostError> {
    super::run_async(&window, async |host| {
        let dir = host.dir.clone();
        let game = PathBuf::from(&host.settings.lock().unwrap().desktop.game_path);
        tauri::async_runtime::spawn_blocking(move || capture_client::has_files(&dir, &game)).await?
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_check(
    window: tauri::WebviewWindow,
    check_updates: Option<bool>,
) -> Result<SdkStatus, HostError> {
    super::run_async(&window, async |host| {
        let dir = host.dir.clone();
        let game = PathBuf::from(&host.settings.lock().unwrap().desktop.game_path);
        tauri::async_runtime::spawn_blocking(move || {
            capture_client::check(&dir, &game, check_updates.unwrap_or(false))
        })
        .await?
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_prepare(window: tauri::WebviewWindow) -> Result<bool, HostError> {
    super::run_async(&window, async |host| host.prepare_sdk().await).await
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_delete(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run_async(&window, async |host| host.delete_sdk().await).await
}
