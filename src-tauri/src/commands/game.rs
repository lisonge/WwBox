use std::path::Path;
use wuwa_game_local::launcher;
use wuwa_protocol::*;

#[tauri::command]
#[specta::specta]
pub async fn game_detect(window: tauri::WebviewWindow) -> Result<Option<String>, HostError> {
    super::run_async(&window, async |host| {
        let saved = host.settings.lock().unwrap().desktop.game_path.clone();
        Ok(tauri::async_runtime::spawn_blocking(move || launcher::detect(&saved)).await?)
    })
    .await
}

/// Every local installation with its channel, for one-click server switching.
#[tauri::command]
#[specta::specta]
pub async fn game_detect_all(window: tauri::WebviewWindow) -> Result<Vec<GameInstall>, HostError> {
    super::run_async(&window, async |host| {
        let saved = host.settings.lock().unwrap().desktop.game_path.clone();
        Ok(tauri::async_runtime::spawn_blocking(move || launcher::detect_installs(&saved)).await?)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn game_choose(window: tauri::WebviewWindow) -> Result<Option<String>, HostError> {
    super::run_async(&window, async |host| {
        let path = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_title(host.text("native", "chooseGame"))
            .add_filter(
                host.text("native", "gameFilter")
                    .split('|')
                    .next()
                    .unwrap_or(""),
                &["exe"],
            )
            .pick_file()
            .await;
        if let Some(file) = path {
            let game = launcher::resolve(file.path())
                .ok_or_else(|| HostError::new(ErrorCode::InvalidGamePath))?;
            Ok(Some(game.to_string_lossy().into_owned()))
        } else {
            Ok(None)
        }
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn game_channel(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<GameChannel, HostError> {
    super::run(&window, |_| {
        Ok(launcher::channel(Path::new(&request.game_path)))
    })
}
