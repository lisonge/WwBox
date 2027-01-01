use std::{fs, path::Path, path::PathBuf};
use wuwa_game_local::{
    launcher,
    local_quests::{self, LocalQuests},
};
use wuwa_protocol::*;

fn read_game<T>(
    request: GamePathRequest,
    read: impl FnOnce(&Path) -> anyhow::Result<T>,
) -> anyhow::Result<T> {
    let root = launcher::game_root(Path::new(&request.game_path))
        .ok_or_else(|| HostError::new(ErrorCode::InvalidGamePath))?;
    read(root)
}

async fn run_capture<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    request: GamePathRequest,
    read: impl FnOnce(&Path) -> anyhow::Result<T> + Send + 'static,
) -> Result<T, HostError> {
    super::run_async(window, async move |host| {
        host.begin_capture()?;
        let result = tauri::async_runtime::spawn_blocking(move || read_game(request, read)).await;
        host.end_capture();
        result?
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn quest_local_read(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<LocalQuests, HostError> {
    run_capture(&window, request, |root| Ok(local_quests::read(root))).await
}

fn read_achievements(
    root: &Path,
    game_running: impl FnOnce() -> std::io::Result<bool>,
    diagnostics_dir: Option<&Path>,
) -> anyhow::Result<NetworkCapture> {
    use GameChannel::*;
    let started = std::time::Instant::now();
    match launcher::channel_at_root(root) {
        Official | WeGame | Bilibili => {}
        Global | GlobalOfficial | GlobalEpic | GlobalSteam => {
            let diagnostic = diagnostics_dir.and_then(|dir| collect_global_diagnostics(root, dir));
            tracing::info!(channel = ?launcher::channel_at_root(root), "global capture unsupported, diagnostics collected");
            return Err(HostError {
                code: ErrorCode::GlobalUnsupported,
                diagnostic,
            }
            .into());
        }
        Unknown => return Err(HostError::new(ErrorCode::UnknownGameChannel).into()),
    }
    if game_running()? {
        return Err(HostError::new(ErrorCode::GameRunning).into());
    }
    let capture = wuwa_game_client::capture(root).map_err(|error| {
        let (code, diagnostic) = match error {
            wuwa_game_client::ClientError::Credentials(message) => {
                (ErrorCode::InvalidCredentials, message)
            }
            wuwa_game_client::ClientError::Network(message) => (ErrorCode::NetworkFailed, message),
        };
        HostError {
            code,
            diagnostic: Some(diagnostic),
        }
    })?;
    tracing::info!(
        uid = capture.uid,
        achievements = capture.achievements.len(),
        elapsed_s = started.elapsed().as_secs(),
        "network capture completed"
    );
    Ok(capture)
}

/// Best effort: salvage the global client's login logs (secrets redacted) into
/// `<data>/logs/global-capture.log` and return the path, so users can export
/// the file for global-support reverse engineering. Never fails the capture.
fn collect_global_diagnostics(root: &Path, data_dir: &Path) -> Option<String> {
    use std::io::Write as _;
    let dir = data_dir.join("logs");
    let path = dir.join("global-capture.log");
    let collected = wuwa_game_client::diagnostics::collect_global(root);
    let entry = format!(
        "\n==== {} | {:?} | {}\n{}",
        chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
        launcher::channel_at_root(root),
        root.display(),
        match collected {
            Ok(report) => report,
            Err(error) => format!("[collection failed: {error}]"),
        },
    );
    if fs::create_dir_all(&dir).is_err() {
        return None;
    }
    let mut file = fs::OpenOptions::new().create(true).append(true).open(&path).ok()?;
    file.write_all(entry.as_bytes()).ok()?;
    Some(path.to_string_lossy().into_owned())
}

/// Direct network capture: reads the SDK credential from the game's own logs,
/// logs in against the login server and pulls achievements, chest and explore
/// progress over the game protocol without launching the game.
#[tauri::command]
#[specta::specta]
pub async fn achievement_network_read(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<NetworkCapture, HostError> {
    run_capture(&window, request, |root| {
        let dir = crate::storage::data_dir()?;
        read_achievements(root, launcher::game_running, Some(&dir))
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn state_get(window: tauri::WebviewWindow) -> Result<DesktopState, HostError> {
    super::run(&window, |host| Ok(host.snapshot()))
}

/// Exports every log file under `<data>/logs` (rolling `app.*.log` plus
/// collected diagnostics such as `global-capture.log`) as a zip via a save
/// dialog. Returns the destination path, or None when the dialog is
/// cancelled; errors with DiagnosticsEmpty when nothing was collected yet.
#[tauri::command]
#[specta::specta]
pub async fn diagnostics_export(
    window: tauri::WebviewWindow,
) -> Result<Option<String>, HostError> {
    let dialog_window = window.clone();
    super::run_async(&window, async move |host| {
        let logs_dir = crate::storage::data_dir()?.join("logs");
        if !has_log_files(&logs_dir) {
            return Err(HostError::new(ErrorCode::DiagnosticsEmpty).into());
        }
        let title = host.text("native", "diagnosticsTitle");
        let file = rfd::AsyncFileDialog::new()
            .set_parent(&dialog_window)
            .set_title(&title)
            .add_filter("ZIP", &["zip"])
            .set_file_name(format!(
                "wwbox-log-{}.zip",
                chrono::Local::now().format("%Y%m%d-%H%M%S")
            ))
            .save_file()
            .await;
        let Some(file) = file else {
            return Ok(None);
        };
        let destination = file.path().to_path_buf();
        let saved = destination.to_string_lossy().into_owned();
        tauri::async_runtime::spawn_blocking(move || {
            write_diagnostics_zip(&logs_dir, &destination)
        })
        .await??;
        Ok(Some(saved))
    })
    .await
}

fn has_log_files(logs_dir: &Path) -> bool {
    fs::read_dir(logs_dir)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .any(|entry| entry.metadata().map(|m| m.is_file()).unwrap_or(false))
        })
        .unwrap_or(false)
}

/// Packs every file currently present in `logs_dir` (flat) plus an `info.txt`
/// manifest into `destination`. Logs share the 7-day retention window enforced
/// by [`crate::logging::prune_stale`], so the archive naturally contains only
/// recent files.
fn write_diagnostics_zip(logs_dir: &Path, destination: &Path) -> anyhow::Result<()> {
    use std::io::Write as _;
    use zip::{CompressionMethod, ZipWriter, write::SimpleFileOptions};
    let mut files: Vec<PathBuf> = fs::read_dir(logs_dir)?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.is_file())
        .collect();
    files.sort();
    let mut zip = ZipWriter::new(fs::File::create(destination)?);
    let options =
        SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    for path in &files {
        let name = path
            .file_name()
            .and_then(|name| name.to_str())
            .ok_or_else(|| anyhow::anyhow!("non-UTF-8 log file name: {}", path.display()))?;
        zip.start_file(name, options)?;
        zip.write_all(&fs::read(path)?)?;
    }
    let retention_days = crate::logging::LOG_RETENTION.as_secs() / 86_400;
    zip.start_file("info.txt", options)?;
    zip.write_all(
        format!(
            "wwbox {}\nexported at {}\nlogs retained for {} days\n",
            env!("CARGO_PKG_VERSION"),
            chrono::Local::now().format("%Y-%m-%d %H:%M:%S"),
            retention_days
        )
        .as_bytes(),
    )?;
    zip.finish()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn capture_checks_path_then_channel_then_process_then_credentials() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let game = root.join("Wuthering Waves.exe");
        let request = || GamePathRequest {
            game_path: game.to_string_lossy().into_owned(),
        };
        let failure = |running: Option<bool>| {
            read_game(request(), |root| {
                read_achievements(root, || Ok(running.expect("process check must be skipped")), None)
            })
            .unwrap_err()
            .downcast::<HostError>()
            .unwrap()
            .code
        };
        assert_eq!(failure(None), ErrorCode::InvalidGamePath);

        let client = root.join("Client/Binaries/Win64/Client-Win64-Shipping.exe");
        fs::create_dir_all(client.parent().unwrap()).unwrap();
        fs::write(client, []).unwrap();
        fs::write(&game, []).unwrap();
        assert_eq!(failure(None), ErrorCode::UnknownGameChannel);

        let manifest = root.join("launcherDownloadConfig.json");
        fs::write(&manifest, r#"{"appId":50004}"#).unwrap();
        assert_eq!(failure(None), ErrorCode::GlobalUnsupported);
        let quests = read_game(request(), |root| Ok(local_quests::read(root))).unwrap();
        assert!(matches!(quests, LocalQuests::Unavailable));

        fs::write(&manifest, r#"{"appId":10003}"#).unwrap();
        assert_eq!(failure(Some(true)), ErrorCode::GameRunning);
        assert_eq!(failure(Some(false)), ErrorCode::InvalidCredentials);
    }

    #[test]
    fn global_capture_appends_redacted_diagnostics() {
        let dir = tempfile::tempdir().unwrap();
        let logs = dir.path().join("game/Client/Saved/Logs");
        fs::create_dir_all(&logs).unwrap();
        fs::write(
            logs.join("Client.log"),
            "[x]SDKlogin Callback. LoginToken = 8f3c1a2b-4d5e-4f60-a1b2-c3d4e5f60718  LoginUID = 998877665",
        )
        .unwrap();
        let data = tempfile::tempdir().unwrap();

        let path = collect_global_diagnostics(dir.path().join("game").as_path(), data.path())
            .expect("diagnostics path");
        assert!(path.ends_with("global-capture.log"));
        let written = fs::read_to_string(&path).unwrap();
        assert!(written.contains("LoginUID = 998877665"));
        assert!(written.contains("8f3c…(len 36)"));
        assert!(!written.contains("8f3c1a2b"));

        // a second attempt appends instead of overwriting
        collect_global_diagnostics(dir.path().join("game").as_path(), data.path()).unwrap();
        let written = fs::read_to_string(&path).unwrap();
        assert_eq!(written.matches("LoginUID = 998877665").count(), 2);
    }

    #[test]
    fn diagnostics_zip_packs_every_log_plus_info() {
        let dir = tempfile::tempdir().unwrap();
        let logs = dir.path().join("logs");
        fs::create_dir_all(&logs).unwrap();
        fs::write(logs.join("app.2027-01-01.log"), "app log line").unwrap();
        fs::write(logs.join("global-capture.log"), "some redacted diagnostics").unwrap();
        let destination = dir.path().join("out.zip");

        write_diagnostics_zip(&logs, &destination).unwrap();
        let file = fs::File::open(&destination).unwrap();
        let mut archive = zip::ZipArchive::new(file).unwrap();
        assert_eq!(archive.file_names().count(), 3);
        let mut contents = String::new();
        std::io::Read::read_to_string(
            &mut archive.by_name("global-capture.log").unwrap(),
            &mut contents,
        )
        .unwrap();
        assert_eq!(contents, "some redacted diagnostics");
        let mut app = String::new();
        std::io::Read::read_to_string(
            &mut archive.by_name("app.2027-01-01.log").unwrap(),
            &mut app,
        )
        .unwrap();
        assert_eq!(app, "app log line");
        let mut info = String::new();
        std::io::Read::read_to_string(&mut archive.by_name("info.txt").unwrap(), &mut info).unwrap();
        assert!(info.starts_with("wwbox "));
        assert!(info.contains("logs retained for 7 days"));
    }

    #[test]
    fn diagnostics_export_reports_empty_without_log_files() {
        let dir = tempfile::tempdir().unwrap();
        assert!(!has_log_files(&dir.path().join("missing")));
        let logs = dir.path().join("logs");
        fs::create_dir_all(&logs).unwrap();
        assert!(!has_log_files(&logs), "empty directory has no logs");
        fs::write(logs.join("app.2027-01-01.log"), []).unwrap();
        assert!(has_log_files(&logs));
    }
}
