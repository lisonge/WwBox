use crate::updates;
use wuwa_protocol::*;

#[tauri::command]
#[specta::specta]
pub async fn frontend_status(window: tauri::WebviewWindow) -> Result<FrontendStatus, HostError> {
    super::run(&window, |host| Ok(host.frontend.status()))
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_check(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.check_frontend();
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_ready(
    window: tauri::WebviewWindow,
    request: VersionRequest,
) -> Result<(), HostError> {
    super::run(&window, |host| host.frontend.ready(&request.version))
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_apply(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        updates::require_enabled()?;
        host.frontend.apply()?;
        window.eval("location.reload()")?;
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_recover(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.require_idle()?;
        updates::require_enabled()?;
        host.frontend.recover()?;
        window.eval("location.reload()")?;
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn update_check(window: tauri::WebviewWindow) -> Result<UpdateCheck, HostError> {
    super::run_async(&window, async |host| host.check_native().await).await
}

#[tauri::command]
#[specta::specta]
pub async fn update_defer(
    window: tauri::WebviewWindow,
    request: VersionRequest,
) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.native.defer(&request.version);
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn update_download(
    window: tauri::WebviewWindow,
    request: UpdateDownloadRequest,
) -> Result<(), HostError> {
    super::run(&window, |host| host.download_native(request))
}

#[tauri::command]
#[specta::specta]
pub async fn update_cancel(window: tauri::WebviewWindow) -> Result<(), HostError> {
    super::run(&window, |host| {
        host.native.cancel();
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn update_restart(
    window: tauri::WebviewWindow,
    request: VersionRequest,
) -> Result<(), HostError> {
    super::run(&window, |host| host.restart_native(&request.version))
}
