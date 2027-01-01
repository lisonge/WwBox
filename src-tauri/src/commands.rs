mod archives;
mod capture;
mod game;
mod settings;
mod updates;
mod window;
use crate::{
    events::{StateChanged, UpdateDownloadChanged, ZoomChanged},
    host::Host,
};
use std::sync::Arc;
use tauri::{Manager, WebviewWindow};
pub use window::window_background;
use wuwa_protocol::{ErrorCode, HostError, HostInfo, PROTOCOL_MAJOR};

fn main_host(window: &WebviewWindow) -> Result<Arc<Host>, HostError> {
    if window.label() != "main" {
        return Err(HostError::new(ErrorCode::InvalidRequest));
    }
    Ok(window.state::<Arc<Host>>().inner().clone())
}

fn run<T>(
    window: &WebviewWindow,
    action: impl FnOnce(Arc<Host>) -> anyhow::Result<T>,
) -> Result<T, HostError> {
    wire_result(action(main_host(window)?))
}

async fn run_async<T>(
    window: &WebviewWindow,
    action: impl AsyncFnOnce(Arc<Host>) -> anyhow::Result<T>,
) -> Result<T, HostError> {
    wire_result(action(main_host(window)?).await)
}

fn wire_result<T>(operation: anyhow::Result<T>) -> std::result::Result<T, HostError> {
    operation.map_err(|error| {
        if let Some(known) = error.downcast_ref::<HostError>() {
            tracing::warn!(code = ?known.code, diagnostic = ?known.diagnostic, "command failed");
            return known.clone();
        }
        let internal = HostError {
            code: ErrorCode::Internal,
            diagnostic: Some(format!("{error:#}")),
        };
        tracing::error!(code = ?internal.code, diagnostic = ?internal.diagnostic, "command failed");
        internal
    })
}

#[tauri::command]
#[specta::specta]
pub async fn host_info(window: tauri::WebviewWindow) -> Result<HostInfo, HostError> {
    run(&window, |host| Ok(host.info()))
}

pub fn bindings() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new()
        .constant("PROTOCOL_MAJOR", PROTOCOL_MAJOR)
        .commands(tauri_specta::collect_commands![
            host_info,
            updates::frontend_status,
            updates::frontend_check,
            updates::frontend_ready,
            updates::frontend_apply,
            updates::frontend_recover,
            capture::state_get,
            settings::settings_get,
            settings::settings_save,
            settings::preferences_save,
            window::theme_set,
            window::zoom_get,
            window::zoom_adjust,
            game::game_detect,
            game::game_detect_all,
            game::game_choose,
            game::game_channel,
            capture::achievement_network_read,
            capture::quest_local_read,
            capture::diagnostics_export,
            archives::archives_read,
            archives::quest_archives_read,
            archives::quest_archive_write,
            archives::quest_archive_delete,
            archives::archive_write,
            archives::archive_delete,
            archives::folder_open,
            updates::update_check,
            updates::update_defer,
            updates::update_download,
            updates::update_cancel,
            updates::update_restart
        ])
        .events(tauri_specta::collect_events![
            StateChanged,
            ZoomChanged,
            UpdateDownloadChanged
        ])
        .error_handling(tauri_specta::ErrorHandlingMode::Result)
}
