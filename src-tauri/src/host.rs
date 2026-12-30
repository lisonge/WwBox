use crate::{launcher, storage, updates, wegame};
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
};
use tauri::Manager;
use tauri_specta::Event;
use wuwa_protocol::*;
use wuwa_rust_probe::{ModelRead, UnstableCapture, memory::MemoryReadError};

fn capture_diagnostic(
    error: &anyhow::Error,
    stage: CollectionStage,
    directory: Option<&Path>,
) -> CollectionDiagnostic {
    let model = error.downcast_ref::<ModelRead>();
    let unstable = error.downcast_ref::<UnstableCapture>();
    let io_error = error.downcast_ref::<std::io::Error>();
    let (code, phase) = if error.is::<MemoryReadError>() {
        ("memoryRead", "model")
    } else if unstable.is_some() {
        ("unstable", "validation")
    } else if model.is_some() {
        ("invalidModel", "validation")
    } else {
        let phase = match stage.as_str() {
            "starting" => "launch",
            "login" => "login",
            "reading" => "heap",
            "closing" => "close",
            _ => "preflight",
        };
        let code = match error.to_string().as_str() {
            "open game runtime" => match io_error {
                Some(e) if e.kind() == std::io::ErrorKind::NotFound => "runtimeMissing",
                _ => "runtimeUnreadable",
            },
            "login timed out" => "loginTimeout",
            "no UID in current game session" => "accountUnknown",
            "account changed in current game session" | "account changed" => "accountChanged",
            "game resources changed" => "resourcesChanged",
            "collect achievement heap" => "heapFailed",
            _ => "unexpected",
        };
        (code, phase)
    };
    CollectionDiagnostic {
        id: uuid::Uuid::new_v4().simple().to_string(),
        code: code.into(),
        phase: phase.into(),
        directory: directory.map(|p| p.to_string_lossy().into_owned()),
        detail: format!("{error:#}"),
        field: None,
        attempts: unstable
            .map(|failure| failure.attempts)
            .or_else(|| model.map(|read| read.attempt)),
        native_error_code: io_error.and_then(std::io::Error::raw_os_error),
    }
}

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Settings {
    #[serde(flatten)]
    pub desktop: DesktopSettings,
    pub zoom: f64,
}

pub struct Host {
    pub app: tauri::AppHandle,
    pub dir: PathBuf,
    pub settings: Mutex<Settings>,
    pub frontend: Arc<updates::Frontend>,
    native_offer: Mutex<Option<updates::Offer>>,
    update_cancel: Mutex<Option<Arc<AtomicBool>>>,
    state: Mutex<DesktopState>,
    operation: Mutex<Option<Arc<AtomicBool>>>,
    pub close_when_idle: AtomicBool,
}
impl Host {
    pub fn info(&self) -> HostInfo {
        HostInfo {
            native_version: self.app.package_info().version.to_string(),
            protocol_major: updates::PROTOCOL,
            capabilities: updates::capabilities(),
            frontend_version: self.frontend.version(),
            updates_configured: updates::ENABLED,
            native_install_allowed: !cfg!(debug_assertions),
            system_language: storage::resolved_language(Language::Auto),
        }
    }
    pub fn check_frontend(self: &Arc<Self>) {
        if !updates::ENABLED {
            return;
        }
        if ["checking", "downloading"]
            .contains(&self.frontend.status()["status"].as_str().unwrap_or(""))
        {
            return;
        }
        self.frontend.set_status(json!({"status":"checking"}));
        let host = self.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let result = (|| -> Result<()> {
                let language =
                    storage::resolved_language(host.settings.lock().unwrap().desktop.language);
                if let Some(offer) =
                    updates::check("wwbox-ui", &host.frontend.version(), language.as_str())?
                {
                    let flag = AtomicBool::new(false);
                    let package =
                        updates::download(&host.dir, &offer, &flag, |received, _total| {
                            host.frontend
                                .set_status(json!({"status":"downloading","received":received}))
                        })?;
                    host.frontend.install(&package, &offer.manifest)?;
                } else {
                    host.frontend.set_status(json!({"status":"current"}));
                }
                Ok(())
            })();
            if let Err(error) = result {
                host.frontend.set_status(json!({"status":"failed","code":if error.to_string().contains("nativeUpgradeRequired") {"nativeUpgradeRequired"} else if error.to_string().contains("updateNotConfigured") {"updateNotConfigured"} else {"checkFailed"}}));
            }
        });
    }
    pub fn new(app: tauri::AppHandle) -> Result<Self> {
        let dir = storage::data_dir()?;
        let mut settings: Settings = serde_json::from_value(storage::settings(&dir)?)?;
        settings.desktop.game_path = launcher::normalize(settings.desktop.game_path);
        let frontend = updates::Frontend::new(&dir)?;
        Ok(Self {
            app,
            dir,
            settings: Mutex::new(settings),
            frontend,
            native_offer: Mutex::new(None),
            update_cancel: Mutex::new(None),
            state: Mutex::new(DesktopState {
                stage: CollectionStage::Ready,
                busy: false,
                error: None,
                history: None,
                sdk_status: None,
                collection_diagnostic: None,
            }),
            operation: Mutex::new(None),
            close_when_idle: AtomicBool::new(false),
        })
    }
    pub fn text(&self, group: &str, key: &str) -> String {
        let language = self.settings.lock().unwrap().desktop.language;
        let locale = storage::native_locale(language);
        locale[group][key].as_str().unwrap_or(key).to_owned()
    }
    pub fn is_busy(&self) -> bool {
        self.operation.lock().unwrap().is_some()
    }
    pub fn snapshot(&self) -> DesktopState {
        self.state.lock().unwrap().clone()
    }
    fn refresh_history(&self) -> Result<()> {
        let history = serde_json::from_value(storage::history(&self.dir)?)?;
        self.state.lock().unwrap().history = Some(history);
        Ok(())
    }
    fn emit(&self) {
        let _ = StateChanged(self.snapshot()).emit(&self.app);
    }
    fn stage(&self, stage: CollectionStage) {
        self.state.lock().unwrap().stage = stage;
        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.set_always_on_top(self.is_busy());
        }
        self.emit();
    }
    fn begin(&self, stage: CollectionStage) -> Result<Arc<AtomicBool>> {
        let mut operation = self.operation.lock().unwrap();
        ensure!(operation.is_none(), HostError::new(ErrorCode::Busy));
        let cancel = Arc::new(AtomicBool::new(false));
        *operation = Some(cancel.clone());
        drop(operation);
        {
            let mut state = self.state.lock().unwrap();
            state.busy = true;
            state.error = None;
            state.collection_diagnostic = None;
            state.sdk_status = None;
        }
        self.stage(stage);
        Ok(cancel)
    }
    pub fn cancel(&self) {
        if let Some(flag) = self.operation.lock().unwrap().as_ref() {
            flag.store(true, Ordering::Relaxed);
        }
        self.stage(CollectionStage::Stopping);
    }
    fn finish(&self, result: Result<()>, cancel: &AtomicBool, diagnostic_dir: Option<&Path>) {
        let current_stage = self.state.lock().unwrap().stage;
        let stage = if cancel.load(Ordering::Relaxed) {
            CollectionStage::Cancelled
        } else if result.is_ok() {
            CollectionStage::Completed
        } else if result
            .as_ref()
            .is_err_and(|e| e.to_string().contains("closeFailed"))
        {
            CollectionStage::CloseFailed
        } else if result
            .as_ref()
            .is_err_and(|e| e.to_string().contains("game exited"))
        {
            CollectionStage::GameExited
        } else {
            CollectionStage::Failed
        };
        let diagnostic = result
            .err()
            .filter(|_| stage == CollectionStage::Failed)
            .map(|error| {
                let value = capture_diagnostic(&error, current_stage, diagnostic_dir);
                if let Some(dir) = diagnostic_dir {
                    let _ = storage::write(
                        &dir.join("diagnostic.json"),
                        &serde_json::to_value(&value).unwrap(),
                    );
                }
                value
            });
        let mut state = self.state.lock().unwrap();
        state.busy = false;
        state.error = diagnostic.as_ref().map(|_| self.text("desktop", "failed"));
        state.collection_diagnostic = diagnostic;
        drop(state);
        *self.operation.lock().unwrap() = None;
        self.stage(stage);
        if self.close_when_idle.load(Ordering::Relaxed) {
            self.app.exit(0);
        }
    }
    fn start_capture(self: &Arc<Self>) -> Result<Value> {
        ensure!(!self.is_busy(), HostError::new(ErrorCode::Busy));
        let settings = self.settings.lock().unwrap().clone();
        let game = PathBuf::from(&settings.desktop.game_path);
        ensure!(
            launcher::valid(&game),
            HostError::new(ErrorCode::InvalidGamePath)
        );
        ensure!(
            wuwa_rust_probe::game::ensure_not_running().is_ok(),
            HostError::new(ErrorCode::GameRunning)
        );
        let detection = launcher::quality(&game).context("game quality")?;
        let requested = settings.desktop.quality.unwrap_or(Quality::Auto).as_str();
        let quality = if requested == "auto" {
            detection["selected"].as_str()
        } else {
            Some(requested)
        };
        let Some(quality) = quality else {
            return Ok(json!("qualityRequired"));
        };
        let quality = quality.to_owned();
        let returned = quality.clone();
        let cancel = self.begin(CollectionStage::Preparing)?;
        let host = self.clone();
        let out = self.dir.join("diagnostics").join(format!(
            "rust-{}",
            chrono::Utc::now().format("%Y%m%d-%H%M%S-%f")
        ));
        tauri::async_runtime::spawn(async move {
            let worker = host.clone();
            let flag = cancel.clone();
            let output = out.clone();
            let result = tauri::async_runtime::spawn_blocking(move || {
                let game = if wegame::is_wegame(&game) {
                    worker.stage(CollectionStage::WeGamePreparing);
                    wegame::inspect(&game, &worker.dir, &flag)?.prepare(
                        &flag,
                        |stage, status| {
                            worker.state.lock().unwrap().sdk_status = Some(status);
                            worker.stage(stage);
                        },
                    )?
                } else {
                    game
                };
                let captured = wuwa_rust_probe::collector::collect(
                    &game,
                    &quality,
                    &output,
                    flag.clone(),
                    |stage| {
                        if !flag.load(Ordering::Relaxed) {
                            use wuwa_rust_probe::collector::Stage;
                            worker.stage(match stage {
                                Stage::Starting => CollectionStage::Starting,
                                Stage::Login => CollectionStage::Login,
                                Stage::Reading => CollectionStage::Reading,
                                Stage::Closing => CollectionStage::Closing,
                            });
                        }
                    },
                )?;
                if !flag.load(Ordering::Relaxed) {
                    storage::write_archive(&worker.dir, &captured)?;
                    worker.refresh_history()?;
                }
                Ok(())
            })
            .await
            .map_err(anyhow::Error::from)
            .and_then(|v| v);
            host.finish(result, &cancel, Some(&out));
            let diagnostics = host.dir.join("diagnostics");
            let _ = tauri::async_runtime::spawn_blocking(move || {
                crate::retention::clean(&diagnostics, 5, 1024 * 1024 * 1024)
            })
            .await;
        });
        Ok(json!(returned))
    }
    fn save_settings(&self, change: impl FnOnce(&mut DesktopSettings)) -> Result<DesktopSettings> {
        let mut settings = self.settings.lock().unwrap();
        let mut next = settings.clone();
        change(&mut next.desktop);
        storage::write(
            &self.dir.join("settings.json"),
            &serde_json::to_value(&next)?,
        )?;
        *settings = next.clone();
        Ok(next.desktop)
    }
}

#[tauri::command]
#[specta::specta]
pub async fn host_info(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<HostInfo, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<HostInfo> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        Ok(host.info())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_status(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<FrontendStatus, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<FrontendStatus> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        Ok(serde_json::from_value(host.frontend.status())?)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_check(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        host.check_frontend();
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_ready(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: VersionRequest,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        host.frontend.ready(request.version.as_str())?;
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_apply(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        ensure!(!host.is_busy(), HostError::new(ErrorCode::Busy));
        ensure!(updates::ENABLED, "updateNotConfigured");
        host.frontend.apply()?;
        window.eval("location.reload()")?;
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn frontend_recover(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        ensure!(!host.is_busy(), HostError::new(ErrorCode::Busy));
        ensure!(!cfg!(debug_assertions), "updateNotConfigured");
        host.frontend.recover()?;
        window.eval("location.reload()")?;
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn state_get(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<DesktopState, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<DesktopState> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        host.refresh_history()?;
        Ok(host.snapshot())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn settings_get(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<DesktopSettings, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<DesktopSettings> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        Ok(host.settings.lock().unwrap().desktop.clone())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn settings_save(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: GameSettingsRequest,
) -> std::result::Result<DesktopSettings, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<DesktopSettings> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        ensure!(!host.is_busy(), HostError::new(ErrorCode::Busy));
        let game_path = launcher::normalize(request.game_path);
        host.save_settings(|settings| {
            settings.game_path = game_path;
            settings.quality = Some(request.quality);
        })
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn preferences_save(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: PreferencesRequest,
) -> std::result::Result<DesktopSettings, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<DesktopSettings> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let settings = host.save_settings(|settings| {
            settings.language = request.language;
            settings.theme = Some(request.theme);
        })?;
        window.set_title(&host.text("common", "desktopTitle"))?;
        Ok(settings)
    }
    .await;
    wire_result(operation)
}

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
) -> std::result::Result<(), HostError> {
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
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
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn zoom_get(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<u32, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<u32> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        Ok((host.settings.lock().unwrap().zoom.clamp(0.25, 5.0) * 100.0).round() as u32)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn zoom_adjust(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: ZoomRequest,
) -> std::result::Result<u32, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<u32> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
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
        storage::write(
            &host.dir.join("settings.json"),
            &serde_json::to_value(&next)?,
        )?;
        *settings = next;
        ZoomChanged(percent as u32).emit(&host.app)?;
        Ok(percent as u32)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn game_detect(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<Option<String>, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<Option<String>> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let saved = host.settings.lock().unwrap().desktop.game_path.clone();
        Ok(tauri::async_runtime::spawn_blocking(move || launcher::detect(&saved)).await?)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn game_choose(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<Option<String>, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<Option<String>> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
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
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn game_quality(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> std::result::Result<Option<GameQuality>, HostError> {
    let operation: Result<Option<GameQuality>> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        launcher::quality(Path::new(&request.game_path))
            .map(serde_json::from_value)
            .transpose()
            .map_err(Into::into)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_has_files(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<bool, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<bool> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let dir = host.dir.clone();
        let found =
            tauri::async_runtime::spawn_blocking(move || crate::auxiliary_sdk::has_files(&dir))
                .await??;
        Ok(found)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_check(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    check_updates: Option<bool>,
) -> std::result::Result<SdkStatus, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<SdkStatus> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let dir = host.dir.clone();
        let game = PathBuf::from(&host.settings.lock().unwrap().desktop.game_path);
        tauri::async_runtime::spawn_blocking(move || {
            crate::auxiliary_sdk::check(&dir, &game, check_updates.unwrap_or(false))
        })
        .await?
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_prepare(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<bool, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<bool> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let cancel = host.begin(CollectionStage::WeGamePreparing)?;
        let flag = cancel.clone();
        let worker = host.clone();
        let result = tauri::async_runtime::spawn_blocking(move || {
            crate::auxiliary_sdk::Package::inspect(&worker.dir)?.prepare(&flag, |status| {
                worker.state.lock().unwrap().sdk_status = Some(status);
                worker.stage(CollectionStage::WeGamePreparing);
            })
        })
        .await?;
        let success = result.is_ok();
        host.finish(result, &cancel, None);
        if success {
            host.stage(CollectionStage::SdkReady);
        }
        Ok(success)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn sdk_delete(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let cancel = host.begin(CollectionStage::WeGamePreparing)?;
        let worker = host.clone();
        let result =
            tauri::async_runtime::spawn_blocking(move || crate::auxiliary_sdk::delete(&worker.dir))
                .await?;
        let success = result.is_ok();
        host.finish(result, &cancel, None);
        ensure!(success, "SDK deletion failed");
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn export_start(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<Option<CaptureResult>, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<Option<CaptureResult>> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        host.start_capture()
            .and_then(|result| serde_json::from_value(result).map_err(Into::into))
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn export_cancel(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        host.cancel();
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn folder_open(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        fs::create_dir_all(host.dir.join("accounts"))?;
        open::that(host.dir.join("accounts"))?;
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn collection_open_diagnostics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let path = host
            .state
            .lock()
            .unwrap()
            .collection_diagnostic
            .as_ref()
            .and_then(|diagnostic| diagnostic.directory.clone());
        if let Some(path) = path {
            open::that(path)?;
        }
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn collection_copy_diagnostics(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        arboard::Clipboard::new()?.set_text(serde_json::to_string_pretty(
            &host.state.lock().unwrap().collection_diagnostic,
        )?)?;
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn collection_export_logs(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> std::result::Result<bool, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<bool> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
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
        tauri::async_runtime::spawn_blocking(move || export_logs(&dir, &game, &destination))
            .await??;
        Ok(true)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn update_check(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<UpdateCheck, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<UpdateCheck> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let current = host.app.package_info().version.to_string();
        let language = storage::resolved_language(host.settings.lock().unwrap().desktop.language);
        let offer = tauri::async_runtime::spawn_blocking(move || {
            updates::check("wwbox-setup", &current, language.as_str())
        })
        .await?;
        match offer {
            Ok(offer) => {
                let release = offer
                    .as_ref()
                    .map(|s| s.manifest.update_offer(&host.app.package_info().version))
                    .transpose()?;
                *host.native_offer.lock().unwrap() = offer;
                Ok(UpdateCheck::Checked { release })
            }
            Err(error) => Ok(updates::check_error(&error)),
        }
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn update_download(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: UpdateDownloadRequest,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let offer = host
            .native_offer
            .lock()
            .unwrap()
            .clone()
            .context("no update offer")?;
        let release = offer.validate()?;
        ensure!(
            release.version == request.version.as_str(),
            "update offer changed"
        );
        let attempt = request.attempt_id.as_str().to_owned();
        let flag = Arc::new(AtomicBool::new(false));
        {
            let mut active = host.update_cancel.lock().unwrap();
            ensure!(active.is_none(), "update already downloading");
            *active = Some(flag.clone());
        }
        let worker = host.clone();
        tauri::async_runtime::spawn_blocking(move || {
            let emit = |data| {
                let _ = UpdateDownloadChanged(data).emit(&worker.app);
            };
            let downloaded = std::cell::Cell::new(0u64);
            let result = updates::download(&worker.dir, &offer, &flag, |received, total| {
                downloaded.set(received);
                emit(UpdateDownload::Downloading {
                    attempt_id: attempt.clone(),
                    received: received as f64,
                    total: total.map(|size| size as f64),
                });
            });
            let event = if flag.load(Ordering::Relaxed) {
                UpdateDownload::Cancelled {
                    attempt_id: attempt,
                    received: 0.0,
                }
            } else if result.is_ok() {
                UpdateDownload::Ready {
                    attempt_id: attempt,
                    received: downloaded.get() as f64,
                }
            } else {
                let failure = if result
                    .as_ref()
                    .is_err_and(|e| e.to_string().contains("integrityFailed"))
                {
                    DownloadFailure::IntegrityFailed
                } else {
                    DownloadFailure::DownloadFailed
                };
                UpdateDownload::Failed {
                    attempt_id: attempt,
                    received: 0.0,
                    failure,
                }
            };
            emit(event);
            *worker.update_cancel.lock().unwrap() = None;
        });
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn update_cancel(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        if let Some(flag) = host.update_cancel.lock().unwrap().as_ref() {
            flag.store(true, Ordering::Relaxed);
        }
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn update_restart(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: VersionRequest,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<()> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        ensure!(!host.is_busy(), HostError::new(ErrorCode::Busy));
        let offer = host
            .native_offer
            .lock()
            .unwrap()
            .clone()
            .context("no update offer")?;
        let release = offer.validate()?;
        ensure!(
            release.version == request.version.as_str(),
            "update offer changed"
        );
        let source = host
            .dir
            .join("updates")
            .join(format!("native-{}", release.version))
            .join("setup.exe");
        updates::launch_installer(&offer.manifest, &source)?;
        host.app.exit(0);
        Ok(())
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn archives_read(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
) -> std::result::Result<String, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    wire_result((|| -> Result<String> {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        Ok(storage::archives(&host.dir)?.to_string())
    })())
}

#[tauri::command]
#[specta::specta]
pub async fn archive_write(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    data: String,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    wire_result((|| -> Result<()> {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        ensure!(!host.is_busy(), HostError::new(ErrorCode::Busy));
        storage::write_archive(&host.dir, &serde_json::from_str(&data)?)?;
        host.refresh_history()?;
        host.emit();
        Ok(())
    })())
}

#[tauri::command]
#[specta::specta]
pub async fn archive_export(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    request: ArchiveExportRequest,
) -> std::result::Result<bool, HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    let operation: Result<bool> = async {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        let dialog = rfd::AsyncFileDialog::new()
            .set_parent(&window)
            .set_file_name(request.file_name)
            .add_filter(
                host.text("native", "jsonFilter")
                    .split('|')
                    .next()
                    .unwrap_or(""),
                &["json"],
            );
        let Some(file) = dialog.save_file().await else {
            return Ok(false);
        };
        file.write(request.data.as_bytes()).await?;
        Ok(true)
    }
    .await;
    wire_result(operation)
}

#[tauri::command]
#[specta::specta]
pub async fn archive_delete(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    key: String,
) -> std::result::Result<(), HostError> {
    let host = app.state::<Arc<Host>>().inner().clone();
    wire_result((|| -> Result<()> {
        ensure!(
            window.label() == "main",
            HostError::new(ErrorCode::InvalidRequest)
        );
        ensure!(!host.is_busy(), HostError::new(ErrorCode::Busy));
        storage::delete_archive(&host.dir, &key)?;
        host.refresh_history()?;
        host.emit();
        Ok(())
    })())
}

fn wire_result<T>(operation: Result<T>) -> std::result::Result<T, HostError> {
    operation.map_err(|error| {
        if let Some(known) = error.downcast_ref::<HostError>() {
            return known.clone();
        }
        HostError {
            code: ErrorCode::Internal,
            diagnostic: Some(format!("{error:#}")),
        }
    })
}

#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type, tauri_specta::Event)]
pub struct StateChanged(pub DesktopState);
#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type, tauri_specta::Event)]
pub struct ZoomChanged(pub u32);
#[derive(Clone, serde::Serialize, serde::Deserialize, specta::Type, tauri_specta::Event)]
pub struct UpdateDownloadChanged(pub UpdateDownload);

pub fn bindings() -> tauri_specta::Builder<tauri::Wry> {
    tauri_specta::Builder::new()
        .constant("PROTOCOL_MAJOR", PROTOCOL_MAJOR)
        .commands(tauri_specta::collect_commands![
            host_info,
            frontend_status,
            frontend_check,
            frontend_ready,
            frontend_apply,
            frontend_recover,
            state_get,
            settings_get,
            settings_save,
            preferences_save,
            theme_set,
            zoom_get,
            zoom_adjust,
            game_detect,
            game_choose,
            game_quality,
            sdk_has_files,
            sdk_check,
            sdk_prepare,
            sdk_delete,
            export_start,
            export_cancel,
            archives_read,
            archive_write,
            archive_export,
            archive_delete,
            folder_open,
            collection_open_diagnostics,
            collection_copy_diagnostics,
            collection_export_logs,
            update_check,
            update_download,
            update_cancel,
            update_restart
        ])
        .events(tauri_specta::collect_events![
            StateChanged,
            ZoomChanged,
            UpdateDownloadChanged
        ])
        .error_handling(tauri_specta::ErrorHandlingMode::Result)
}

fn export_logs(dir: &Path, game: &Path, destination: &Path) -> Result<()> {
    let mut zip = zip::ZipWriter::new(fs::File::create(destination)?);
    let options = zip::write::SimpleFileOptions::default()
        .compression_method(zip::CompressionMethod::Deflated);
    fn append(
        zip: &mut zip::ZipWriter<fs::File>,
        root: &Path,
        current: &Path,
        prefix: &str,
        options: zip::write::SimpleFileOptions,
    ) -> Result<()> {
        if !current.is_dir() {
            return Ok(());
        }
        for entry in fs::read_dir(current)? {
            let entry = entry?;
            let path = entry.path();
            if entry.file_type()?.is_dir() {
                append(zip, root, &path, prefix, options)?;
            } else if entry.file_type()?.is_file()
                && path.extension().is_some_and(|e| {
                    e == "log"
                        || e == "txt"
                        || (e == "json" && path.file_name().is_some_and(|n| n == "diagnostic.json"))
                })
            {
                zip.start_file(
                    format!(
                        "{prefix}/{}",
                        path.strip_prefix(root)?
                            .to_string_lossy()
                            .replace('\\', "/")
                    ),
                    options,
                )?;
                std::io::copy(&mut fs::File::open(path)?, zip)?;
            }
        }
        Ok(())
    }
    let diagnostics = dir.join("diagnostics");
    append(&mut zip, &diagnostics, &diagnostics, "diagnostics", options)?;
    if let Some(root) = game.parent() {
        let logs = root.join("Client/Saved/Logs");
        append(&mut zip, &logs, &logs, "game", options)?;
    }
    zip.start_file("host.txt", options)?;
    zip.write_all(b"Tauri / Rust; no .NET runtime dependency\n")?;
    zip.finish()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Read;
    use wuwa_rust_probe::memory::{Process, Reader};

    #[test]
    fn exported_logs_include_capture_warnings_without_raw_snapshots() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let run = root.join("diagnostics/rust-test");
        fs::create_dir_all(run.join("attempt-1")).unwrap();
        let warning = "Warning: read achievement model (attempt 1, snapshot 1): achievement 42: invalid CurrentProgress=-7; using null";
        fs::write(run.join("capture.log"), warning).unwrap();
        fs::write(run.join("attempt-1/first-memory.json"), "{}").unwrap();
        fs::write(run.join("attempt-1/heap.nettrace"), []).unwrap();
        let path = root.join("logs.zip");
        export_logs(&root, &root.join("game/game.exe"), &path).unwrap();
        let mut zip = zip::ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        let mut text = String::new();
        zip.by_name("diagnostics/rust-test/capture.log")
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        assert_eq!(text, warning);
        assert!(!zip.file_names().any(|name| name.contains("attempt-1")));
        drop(zip);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn memory_read_keeps_the_system_error_through_snapshot_context() {
        // An invalid handle exercises the Windows failure path without opening a game process.
        let process = Process::borrowed(std::ptr::null_mut());
        let error = Reader::new(&process)
            .snapshot(1, 1)
            .context(ModelRead {
                attempt: 3,
                snapshot: 2,
            })
            .unwrap_err();
        let diagnostic = capture_diagnostic(&error, CollectionStage::Reading, None);
        assert_eq!(diagnostic.code, "memoryRead");
        assert_eq!(diagnostic.phase, "model");
        assert_eq!(diagnostic.attempts, Some(3));
        let native = diagnostic.native_error_code.unwrap();
        assert!(diagnostic.detail.contains("attempt 3, snapshot 2"));
        assert!(diagnostic.detail.contains("ReadProcessMemory failed"));
        assert!(diagnostic.detail.contains(&format!("os error {native}")));
    }

    #[test]
    fn exhausted_retries_keep_the_last_reason_and_attempt_count() {
        let error = anyhow::anyhow!("empty dictionary")
            .context("AchievementMap")
            .context(ModelRead {
                attempt: 8,
                snapshot: 1,
            })
            .context(UnstableCapture { attempts: 8 });
        let diagnostic = capture_diagnostic(&error, CollectionStage::Reading, None);
        assert_eq!(diagnostic.code, "unstable");
        assert_eq!(diagnostic.phase, "validation");
        assert_eq!(diagnostic.attempts, Some(8));
        assert!(
            diagnostic
                .detail
                .ends_with("AchievementMap: empty dictionary")
        );
    }

    #[test]
    fn model_validation_and_heap_failures_have_distinct_phases() {
        let model = anyhow::anyhow!("missing field AchievementMap").context(ModelRead {
            attempt: 1,
            snapshot: 1,
        });
        let diagnostic = capture_diagnostic(&model, CollectionStage::Reading, None);
        assert_eq!(diagnostic.code, "invalidModel");
        assert_eq!(diagnostic.phase, "validation");
        assert_eq!(diagnostic.native_error_code, None);
        assert!(diagnostic.detail.contains("missing field AchievementMap"));

        let heap = anyhow::anyhow!("incomplete heap capture").context("collect achievement heap");
        let diagnostic = capture_diagnostic(&heap, CollectionStage::Reading, None);
        assert_eq!(diagnostic.code, "heapFailed");
        assert_eq!(diagnostic.phase, "heap");
    }
}
