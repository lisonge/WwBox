use crate::storage;
use std::fs;
use wuwa_protocol::*;

#[tauri::command]
#[specta::specta]
pub async fn folder_open(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        fs::create_dir_all(host.dir.join("accounts"))?;
        open::that(host.dir.join("accounts"))?;
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn archives_read(window: tauri::WebviewWindow) -> Result<String, HostError> {
    super::run(
        &window,
        |host| Ok(storage::archives(&host.dir)?.to_string()),
    )
}

#[tauri::command]
#[specta::specta]
pub async fn quest_archives_read(window: tauri::WebviewWindow) -> Result<String, HostError> {
    super::run(&window, |host| {
        Ok(storage::quest_archives(&host.dir)?.to_string())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn quest_archive_write(
    window: tauri::WebviewWindow,
    data: String,
) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        storage::write_quest_archive(&host.dir, serde_json::from_str(&data)?)
    })
}

#[tauri::command]
#[specta::specta]
pub async fn quest_archive_delete(
    window: tauri::WebviewWindow,
    key: String,
) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        storage::delete_quest_archive(&host.dir, &key)
    })
}

#[tauri::command]
#[specta::specta]
pub async fn archive_write(window: tauri::WebviewWindow, data: String) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        storage::write_archive(&host.dir, &serde_json::from_str(&data)?)?;
        host.refresh_history()?;
        host.emit();
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn archive_delete(window: tauri::WebviewWindow, key: String) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        storage::delete_archive(&host.dir, &key)?;
        host.refresh_history()?;
        host.emit();
        Ok(())
    })
}
