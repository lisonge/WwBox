use crate::events::ZoomChanged;
use tauri_specta::Event;
use wuwa_protocol::*;
pub fn window_background(dark: bool) -> tauri::window::Color {
    if dark {
        tauri::window::Color(17, 21, 33, 255)
    } else {
        tauri::window::Color(238, 240, 245, 255)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn theme_set(
    window: tauri::WebviewWindow,
    request: ThemeRequest,
) -> Result<(), HostError> {
    super::run(&window, |_host| {
        window.set_background_color(Some(window_background(request.dark)))?;
        window.set_theme(if request.auto {
            None
        } else {
            Some(if request.dark {
                tauri::Theme::Dark
            } else {
                tauri::Theme::Light
            })
        })?;
        Ok(())
    })
}

#[tauri::command]
#[specta::specta]
pub async fn zoom_get(window: tauri::WebviewWindow) -> Result<u32, HostError> {
    super::run(&window, |host| {
        Ok((host.settings.lock().unwrap().zoom.clamp(0.25, 5.0) * 100.0).round() as u32)
    })
}

#[tauri::command]
#[specta::specta]
pub async fn zoom_adjust(
    window: tauri::WebviewWindow,
    request: ZoomRequest,
) -> Result<u32, HostError> {
    super::run(&window, |host| {
        let levels = [
            25, 33, 50, 67, 75, 80, 90, 100, 110, 125, 150, 175, 200, 250, 300, 400, 500,
        ];
        let mut settings = host.settings.lock().unwrap();
        let current = (settings.zoom * 100.0).round() as i64;
        let percent = match request.direction {
            ZoomDirection::In => *levels.iter().find(|&&v| v > current).unwrap_or(&500),
            ZoomDirection::Out => *levels.iter().rev().find(|&&v| v < current).unwrap_or(&25),
            ZoomDirection::Reset => 100,
        };
        let mut next = settings.clone();
        next.zoom = percent as f64 / 100.0;
        window.set_zoom(percent as f64 / 100.0)?;
        next.save(&host.dir)?;
        *settings = next;
        ZoomChanged(percent as u32).emit(&host.app)?;
        Ok(percent as u32)
    })
}
