//! The single logging entry point for the Rust host.
//!
//! Everything logs through `tracing` into one daily-rotating file,
//! `<data>/logs/app.log` (7 files kept). Debug builds additionally mirror to
//! stdout for local development. The subscriber is initialized exactly once,
//! in `main`, after the data directory is known; tests run without a
//! subscriber, where all `tracing` macros become no-ops.
use tracing_appender::non_blocking::WorkerGuard;
use tracing_subscriber::{EnvFilter, layer::SubscriberExt, util::SubscriberInitExt};

/// How long any file under `<data>/logs` is kept before being pruned.
pub const LOG_RETENTION: std::time::Duration = std::time::Duration::from_secs(7 * 24 * 60 * 60);

pub fn init(data_dir: &std::path::Path) -> WorkerGuard {
    let logs = data_dir.join("logs");
    let _ = std::fs::create_dir_all(&logs);
    prune_stale(&logs, LOG_RETENTION);
    let appender = tracing_appender::rolling::RollingFileAppender::builder()
        .rotation(tracing_appender::rolling::Rotation::DAILY)
        .max_log_files(7)
        .filename_prefix("app")
        .filename_suffix("log")
        .build(&logs)
        .expect("build rolling log appender");
    let (writer, guard) = tracing_appender::non_blocking(appender);
    let filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info"));

    let file_layer = tracing_subscriber::fmt::layer()
        .with_writer(writer)
        .with_ansi(false);
    #[cfg(debug_assertions)]
    {
        tracing_subscriber::registry()
            .with(filter)
            .with(file_layer)
            .with(tracing_subscriber::fmt::layer())
            .init();
    }
    #[cfg(not(debug_assertions))]
    {
        tracing_subscriber::registry()
            .with(filter)
            .with(file_layer)
            .init();
    }
    guard
}

/// Deletes every regular file in `dir` last modified longer than `max_age`
/// ago, so all log kinds (not only the rolling `app.*.log`) share the same
/// retention window. Errors are ignored: the appender may hold open handles
/// on the file being written, and a best-effort cleanup must never block
/// startup.
pub fn prune_stale(dir: &std::path::Path, max_age: std::time::Duration) {
    let cutoff = std::time::SystemTime::now() - max_age;
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        let path = entry.path();
        let Ok(metadata) = entry.metadata() else {
            continue;
        };
        if !metadata.is_file() {
            continue;
        }
        let stale = metadata
            .modified()
            .map(|modified| modified < cutoff)
            .unwrap_or(false);
        if stale {
            let _ = std::fs::remove_file(&path);
            tracing::debug!(path = %path.display(), "pruned stale log");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{fs::File, time::Duration};

    #[test]
    fn prunes_only_files_older_than_retention() {
        let dir = tempfile::tempdir().unwrap();
        let stale_path = dir.path().join("global-capture.log");
        let fresh_path = dir.path().join("app.2027-01-01.log");
        File::create(&stale_path).unwrap();
        File::create(&fresh_path).unwrap();
        let stale_age = LOG_RETENTION + Duration::from_secs(60);
        File::options()
            .write(true)
            .open(&stale_path)
            .unwrap()
            .set_modified(std::time::SystemTime::now() - stale_age)
            .unwrap();

        prune_stale(dir.path(), LOG_RETENTION);

        assert!(!stale_path.exists(), "stale log must be pruned");
        assert!(fresh_path.exists(), "fresh log must survive");
    }

    #[test]
    fn pruning_missing_directory_is_noop() {
        prune_stale(std::path::Path::new("Z:/definitely/missing"), LOG_RETENTION);
    }
}
