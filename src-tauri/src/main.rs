#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod capture;
mod capture_client;
mod commands;
#[cfg(debug_assertions)]
mod debug_ui;
mod events;
mod host;
mod launcher;
mod locale;
mod net;
mod retention;
mod storage;
mod updates;
mod webview2;

use std::{
    borrow::Cow,
    sync::{Arc, atomic::Ordering},
};
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn main() {
    if let Some(path) = std::env::args()
        .skip_while(|arg| arg != "--export-bindings")
        .nth(1)
    {
        commands::bindings()
            .export(specta_typescript::Typescript::default(), path)
            .expect("export bindings");
        return;
    }
    let bindings = commands::bindings();
    #[cfg(debug_assertions)]
    let mut context = tauri::generate_context!(assets = debug_ui::DebugAssets::new());
    #[cfg(not(debug_assertions))]
    let mut context = tauri::generate_context!();
    let legacy_window_state = if cfg!(debug_assertions) {
        context.config_mut().identifier.push_str(".debug");
        None
    } else {
        std::env::var_os("APPDATA").map(|path| {
            std::path::PathBuf::from(path)
                .join(&context.config().identifier)
                .join(".window-state.json")
        })
    };
    let data = storage::data_dir().expect("application data directory");
    // Host::new marks a pending UI update as trying. Only do that if its WebView can run.
    if !webview2::check_runtime(&data) {
        return;
    }
    let window_path = storage::window_state_path(&data, legacy_window_state.as_deref())
        .expect("window state path");
    let window_state = tauri_plugin_window_state::Builder::default()
        .with_state_flags(
            tauri_plugin_window_state::StateFlags::all()
                & !tauri_plugin_window_state::StateFlags::VISIBLE,
        )
        .with_filename(window_path.to_string_lossy());
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .plugin(window_state.build())
        .invoke_handler(bindings.invoke_handler())
        .setup(move |app| {
            bindings.mount_events(app);
            let host = Arc::new(host::Host::new(app.handle().clone())?);
            if !cfg!(debug_assertions) && std::env::args().any(|a| a == "--reset-ui") { host.frontend.recover()?; }
            app.manage(host.clone());
            let state = host.clone();
            let title = host.text("common", "desktopTitle");
            let theme = match host.settings.lock().unwrap().desktop.theme {
                Some(wuwa_protocol::Theme::Dark) => Some(tauri::Theme::Dark),
                Some(wuwa_protocol::Theme::Light) => Some(tauri::Theme::Light),
                _ => None,
            };
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("/".into()));
            #[cfg(debug_assertions)]
            let window = window.initialization_script(debug_ui::RELOAD_SHORTCUT);
            let window = window
                // Preserve Wry's defaults and disable only the elastic overscroll effect.
                .additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,ElasticOverscroll")
                .title(title)
                // Restore geometry while hidden; reveal only after the document has loaded.
                .visible(false)
                .theme(theme)
                .on_page_load(|window, payload| {
                    if payload.event() == tauri::webview::PageLoadEvent::Finished {
                        let _ = window.show();
                    }
                })
                .inner_size(1060.0, 760.0)
                .min_inner_size(720.0, 540.0)
                .data_directory(host.dir.join("TauriWebView2"))
                .initialization_script("window.__WUWA_TAURI__ = true;")
                .on_web_resource_request(move |request, response| {
                    if state.frontend.uses_downloaded()
                        && let Some((data, mime)) = state.frontend.asset(request.uri().path())
                    {
                        *response.status_mut() = tauri::http::StatusCode::OK;
                        *response.body_mut() = Cow::Owned(data);
                        response.headers_mut().insert("content-type", mime.parse().unwrap());
                    }
                    response.headers_mut().remove("content-length");
                    response.headers_mut().insert("cache-control", "no-store".parse().unwrap());
                    if response
                        .headers()
                        .get("content-type")
                        .is_some_and(|v| v.to_str().unwrap_or("").contains("text/html"))
                    {
                        let settings = serde_json::to_string(&*state.settings.lock().unwrap()).unwrap()
                            .replace('<', "\\u003c");
                        let body = String::from_utf8_lossy(response.body()).replacen(
                            "<head>",
                            &format!("<head><script>window.__WUWA_SETTINGS__={settings};window.__WUWA_HOST__={};</script>",serde_json::to_string(&state.info()).unwrap().replace('<',"\\u003c")),
                            1,
                        );
                        *response.body_mut() = Cow::Owned(body.into_bytes());
                        response.headers_mut().remove("content-length");
                    }
                })
                .on_navigation(|url| {
                    url.host_str() == Some("tauri.localhost") || url.scheme() == "tauri"
                })
                .on_new_window(|url, _| {
                    if url.scheme() == "https" || url.scheme() == "http" {
                        let url = url.to_string();
                        tauri::async_runtime::spawn_blocking(move || {
                            if let Err(error) = open::that_detached(url) {
                                eprintln!("Failed to open external link: {error}");
                            }
                        });
                    }
                    tauri::webview::NewWindowResponse::Deny
                })
                .build()?;
            window.set_background_color(Some(commands::window_background(window.theme()? == tauri::Theme::Dark)))?;
            window.set_zoom(
                host.settings.lock().unwrap().zoom
                    .clamp(0.25, 5.0),
            )?;
            let close_host = host.clone();
            let close_window = window.clone();
            window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event
                    && close_host.is_busy()
                {
                    api.prevent_close();
                    let confirm = close_host.text("native", "quitApplication");
                    let answer = rfd::MessageDialog::new()
                        .set_parent(&close_window)
                        .set_title(close_host.text("common", "desktopTitle"))
                        .set_description(close_host.text("native", "quitCapturePrompt"))
                        .set_buttons(rfd::MessageButtons::OkCancelCustom(confirm.clone(), close_host.text("common", "cancel")))
                        .show();
                    if answer == rfd::MessageDialogResult::Custom(confirm) {
                        if close_host.is_busy() {
                            close_host.close_when_idle.store(true, Ordering::Relaxed);
                            close_host.cancel();
                        } else {
                            let _ = close_window.close();
                        }
                    }
                }
            });
            #[cfg(debug_assertions)]
            debug_ui::watch_builds(window, host.clone());
            let recovery = host.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(30)).await;
                if !cfg!(debug_assertions) && recovery.frontend.needs_confirmation() && !recovery.is_busy() {
                    let _ = recovery.frontend.recover();
                    if let Some(window) = recovery.app.get_webview_window("main") { let _ = window.eval("location.reload()"); }
                }
            });
            host.check_frontend();
            Ok(())
        })
        .run(context)
        .expect("Tauri application");
}
