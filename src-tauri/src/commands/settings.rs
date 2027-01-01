use wuwa_game_local::launcher;
use wuwa_protocol::*;

#[tauri::command]
#[specta::specta]
pub async fn settings_get(window: tauri::WebviewWindow) -> Result<DesktopSettings, HostError> {
    super::run(&window, |host| {
        Ok(host.settings.lock().unwrap().desktop.clone())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn settings_save(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<DesktopSettings, HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        let game_path = launcher::normalize(request.game_path);
        host.save_settings(|settings| {
            settings.game_path = game_path;
        })
    })
}

#[tauri::command]
#[specta::specta]
pub async fn preferences_save(
    window: tauri::WebviewWindow,
    request: PreferencesRequest,
) -> Result<DesktopSettings, HostError> {
    super::run(&window, |host| {
        let settings = host.save_settings(|settings| {
            settings.language = request.language;
            settings.theme = Some(request.theme);
        })?;
        window.set_title(&host.text("common", "desktopTitle"))?;
        Ok(settings)
    })
}
