use super::environment;
use crate::{launcher::Running, storage, updates::Native};
use anyhow::Result;
use serde_json::Value;
use std::{fs, io::Write, path::Path};
use wuwa_protocol::{CaptureProgram, CollectionDiagnostic, CollectionStage, HostInfo};
use wuwa_rust_probe::{CaptureError, ModelRead, UnstableCapture, memory::MemoryReadError};

pub(super) fn capture_diagnostic(
    error: &anyhow::Error,
    stage: CollectionStage,
    directory: Option<&Path>,
) -> CollectionDiagnostic {
    let model = error.downcast_ref::<ModelRead>();
    let unstable = error.downcast_ref::<UnstableCapture>();
    let io_error = error.downcast_ref::<std::io::Error>();
    let (code, phase) = if error.is::<MemoryReadError>() {
        ("memoryRead", "model")
    } else if matches!(
        error.downcast_ref::<CaptureError>(),
        Some(CaptureError::WindowTimeout)
    ) {
        ("windowTimeout", "window")
    } else if unstable.is_some() {
        ("unstable", "validation")
    } else if model.is_some() {
        ("invalidModel", "validation")
    } else {
        let phase = match stage {
            CollectionStage::Starting => "launch",
            CollectionStage::Login => "login",
            CollectionStage::Reading => "heap",
            CollectionStage::Closing => "close",
            _ => "preflight",
        };
        let code = match error.downcast_ref::<CaptureError>() {
            Some(CaptureError::OpenRuntime) => match io_error {
                Some(e) if e.kind() == std::io::ErrorKind::NotFound => "runtimeMissing",
                _ => "runtimeUnreadable",
            },
            Some(CaptureError::LoginTimeout) => "loginTimeout",
            Some(CaptureError::AccountUnknown) => "accountUnknown",
            Some(CaptureError::SessionChanged | CaptureError::AccountChanged) => "accountChanged",
            Some(CaptureError::ResourcesChanged) => "resourcesChanged",
            Some(CaptureError::HeapFailed) => "heapFailed",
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

pub fn document(diagnostic: &CollectionDiagnostic) -> Value {
    let mut value = serde_json::json!(diagnostic);
    if let Some(dir) = &diagnostic.directory
        && let Ok(environment) = storage::read(&Path::new(dir).join("environment.json"))
    {
        value["environment"] = environment;
    }
    value
}

// A blocked preflight never enters the capture worker or creates a session.
pub fn record_blocked(
    dir: &Path,
    host: &HostInfo,
    native: &Native,
    running: &Running,
    blockers: &[CaptureProgram],
) {
    let record = serde_json::json!({
        "recordedAt": chrono::Local::now().to_rfc3339(),
        "nativeVersion": host.native_version,
        "frontendVersion": host.frontend_version,
        "runningPrograms": running,
        "blockedBy": blockers,
        "nativeUpdate": native.diagnostics(),
    });
    if let Err(error) = storage::write(&dir.join("diagnostics/lastBlockedCapture.json"), &record) {
        eprintln!("Failed to save blocked capture diagnostics: {error:#}");
    }
}

pub fn export_logs(
    dir: &Path,
    game: &Path,
    destination: &Path,
    host: &HostInfo,
    native: &Native,
) -> Result<()> {
    let export_environment = environment::snapshot(host, native, game, None);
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
            let kind = entry.file_type()?;
            if kind.is_dir() {
                append(zip, root, &path, prefix, options)?;
                continue;
            }
            let session_json = prefix == "diagnostics"
                && current.parent() == Some(root)
                && path
                    .file_name()
                    .is_some_and(|n| n == "diagnostic.json" || n == "environment.json");
            let log = path.extension().is_some_and(|e| e == "log" || e == "txt");
            let blocked = prefix == "diagnostics"
                && current == root
                && entry.file_name() == "lastBlockedCapture.json";
            if kind.is_file() && (session_json || blocked || log) {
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
    zip.start_file("environment.json", options)?;
    serde_json::to_writer_pretty(&mut zip, &export_environment)?;
    zip.finish()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Context;
    use std::io::Read;
    use wuwa_rust_probe::memory::{Process, Reader};

    fn host_info() -> HostInfo {
        HostInfo {
            native_version: "0.5.0".into(),
            frontend_version: "0.5.1".into(),
            protocol_major: wuwa_protocol::PROTOCOL_MAJOR,
            system_language: "en".into(),
            capabilities: Default::default(),
            updates_configured: true,
            native_install_allowed: true,
        }
    }

    #[test]
    fn exported_logs_include_capture_warnings_without_raw_snapshots() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let run = root.join("diagnostics/rust-test");
        fs::create_dir_all(run.join("attempt-1")).unwrap();
        let warning = "Warning: read achievement model (attempt 1, snapshot 1): achievement 42: invalid CurrentProgress=-7; using null";
        fs::write(run.join("capture.log"), warning).unwrap();
        fs::write(run.join("attempt-1/first-memory.json"), "{}").unwrap();
        fs::write(run.join("attempt-1/heap.nettrace"), []).unwrap();
        fs::write(run.join("attempt-1/environment.json"), "{}").unwrap();
        let game = root.join("game/game.exe");
        let game_logs = root.join("game/Client/Saved/Logs");
        fs::create_dir_all(&game_logs).unwrap();
        fs::write(game_logs.join("environment.json"), "{}").unwrap();
        let error = anyhow::anyhow!("test failure");
        let diagnostic = capture_diagnostic(&error, CollectionStage::Reading, Some(&run));
        let legacy = document(&diagnostic);
        assert!(legacy.get("environment").is_none());
        storage::write(
            &root.join("diagnostics/rust-older/diagnostic.json"),
            &legacy,
        )
        .unwrap();
        let mut previous = host_info();
        previous.native_version = "0.4.1".into();
        previous.frontend_version = "0.4.2".into();
        let native = Native::default();
        let running = Running {
            launcher: true,
            ..Default::default()
        };
        record_blocked(
            &root,
            &previous,
            &native,
            &running,
            &running.blockers(false),
        );
        let session = environment::snapshot(
            &previous,
            &native,
            &game,
            Some(wuwa_protocol::ResourceTier::Uhd),
        );
        storage::write(&run.join("environment.json"), &session).unwrap();
        storage::write(&run.join("diagnostic.json"), &document(&diagnostic)).unwrap();
        let path = root.join("logs.zip");
        export_logs(&root, &game, &path, &host_info(), &native).unwrap();
        let mut zip = zip::ZipArchive::new(fs::File::open(&path).unwrap()).unwrap();
        let mut text = String::new();
        zip.by_name("diagnostics/rust-test/capture.log")
            .unwrap()
            .read_to_string(&mut text)
            .unwrap();
        assert_eq!(text, warning);
        assert!(!zip.file_names().any(|name| name.contains("attempt-1")));
        assert!(zip.by_name("game/environment.json").is_err());
        let mut read =
            |name| serde_json::from_reader::<_, Value>(zip.by_name(name).unwrap()).unwrap();
        assert_eq!(read("diagnostics/rust-older/diagnostic.json"), legacy);
        let blocked = read("diagnostics/lastBlockedCapture.json");
        assert_eq!(blocked["runningPrograms"]["launcher"], true);
        assert_eq!(blocked["blockedBy"], serde_json::json!(["launcher"]));
        assert_eq!(blocked["nativeUpdate"], native.diagnostics());
        assert_eq!(read("diagnostics/rust-test/environment.json"), session);
        let failed = read("diagnostics/rust-test/diagnostic.json");
        assert_eq!(failed["environment"], session);
        assert_eq!(failed["detail"], "test failure");
        assert_eq!(session["source"], "capture");
        assert_eq!(session["nativeUpdate"], native.diagnostics());
        for name in ["game", "launcher", "wegame"] {
            assert!(session["runningPrograms"][name].is_boolean());
        }
        assert_eq!(session["host"]["nativeVersion"], "0.4.1");
        assert_eq!(session["host"]["frontendVersion"], "0.4.2");
        assert_eq!(session["game"]["quality"], "uhd");
        let current = read("environment.json");
        assert_eq!(current["source"], "export");
        assert_eq!(current["host"]["nativeVersion"], "0.5.0");
        assert_eq!(current["host"]["frontendVersion"], "0.5.1");
        assert!(current["game"]["packageVersion"].is_null());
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

        let heap = anyhow::anyhow!("incomplete heap capture").context(CaptureError::HeapFailed);
        let diagnostic = capture_diagnostic(&heap, CollectionStage::Reading, None);
        assert_eq!(diagnostic.code, "heapFailed");
        assert_eq!(diagnostic.phase, "heap");
    }

    #[test]
    fn startup_and_login_timeouts_identify_the_waiting_stage() {
        let error = anyhow::Error::new(CaptureError::WindowTimeout);
        let diagnostic = capture_diagnostic(&error, CollectionStage::Starting, None);
        assert_eq!(diagnostic.code, "windowTimeout");
        assert_eq!(diagnostic.phase, "window");

        let error = anyhow::Error::new(CaptureError::LoginTimeout);
        let diagnostic = capture_diagnostic(&error, CollectionStage::Login, None);
        assert_eq!(diagnostic.code, "loginTimeout");
        assert_eq!(diagnostic.phase, "login");
    }

    #[test]
    fn outer_context_preserves_diagnostic_code() {
        let error = anyhow::Error::new(CaptureError::SessionChanged).context("read session");
        let diagnostic = capture_diagnostic(&error, CollectionStage::Reading, None);
        assert_eq!(diagnostic.code, "accountChanged");
        assert!(
            diagnostic
                .detail
                .contains("account changed in current game session")
        );
    }
}
