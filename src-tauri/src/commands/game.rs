use crate::{capture::diagnostic, launcher};
use std::path::Path;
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
pub async fn game_quality(
    window: tauri::WebviewWindow,
    request: GameQualityRequest,
) -> Result<Option<GameQuality>, HostError> {
    super::run(&window, |host| {
        let mut quality = launcher::quality(Path::new(&request.game_path));
        if request.check_running
            && let Some(game) = &mut quality
        {
            let running = launcher::running_programs()?;
            game.running_programs = running.blockers(game.wegame);
            if !game.running_programs.is_empty() {
                diagnostic::record_blocked(
                    &host.dir,
                    &host.info(),
                    &host.native,
                    &running,
                    &game.running_programs,
                );
            }
        }
        Ok(quality)
    })
}
