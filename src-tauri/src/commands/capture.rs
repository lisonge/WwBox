use crate::capture::diagnostic::{document, export_logs};
use std::path::PathBuf;
use wuwa_protocol::*;

#[tauri::command]
#[specta::specta]
pub async fn state_get(window: tauri::WebviewWindow) -> Result<DesktopState, HostError> {
    super::run(&window, |host| {
        host.refresh_history()?;
        Ok(host.snapshot())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn export_start(
    window: tauri::WebviewWindow,
) -> Result<Option<CaptureResult>, HostError> {
    super::run(&window, |host| host.start_capture().map(Some))
}

#[tauri::command]
#[specta::specta]
pub async fn export_cancel(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.cancel();
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn collection_open_diagnostics(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        if let Some(path) = host
            .snapshot()
            .collection_diagnostic
            .and_then(|d| d.directory)
        {
            open::that(path)?;
        }
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn collection_copy_diagnostics(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        arboard::Clipboard::new()?.set_text(serde_json::to_string_pretty(
            &host.snapshot().collection_diagnostic.as_ref().map(document),
        )?)?;
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn collection_export_logs(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<bool, HostError> {
    super::run_async(&window, async |host| {
        let game = PathBuf::from(request.game_path.as_str());
        let dialog = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_file_name("WwBox-logs.zip")
            .add_filter(
                host.text("native", "zipFilter")
                    .split('|')
                    .next()
                    .unwrap_or(""),
                &["zip"],
            );
        let Some(file) = dialog.save_file().await else {
            return Ok(false);
        };
        let dir = host.dir.clone();
        let destination = file.path().to_owned();
        tauri::async_runtime::spawn_blocking(move || {
            export_logs(&dir, &game, &destination, &host.info(), &host.native)
        })
        .await??;
        Ok(true)
    })
    .await
}
