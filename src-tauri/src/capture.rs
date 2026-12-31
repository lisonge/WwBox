pub mod diagnostic;
mod environment;
pub mod local_quests;
mod operation;

use crate::{capture_client, host::Host, launcher, storage};
use anyhow::{Context, Result, ensure};
pub use operation::Operations;
use operation::Task;
use std::{
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
};
use wuwa_protocol::{
    CaptureReceipt, CaptureResult, CollectionStage, ErrorCode, HostError, Quality, ResourceTier,
};
use wuwa_rust_probe::{
    AccountCapture,
    collector::{self, Stage},
};

fn select_quality(
    requested: Option<Quality>,
    detected: Option<ResourceTier>,
) -> Option<ResourceTier> {
    match requested.unwrap_or(Quality::Auto) {
        Quality::Auto => detected,
        Quality::Sd => Some(ResourceTier::Sd),
        Quality::Hd => Some(ResourceTier::Hd),
        Quality::Uhd => Some(ResourceTier::Uhd),
    }
}

impl Host {
    pub fn start_capture(self: &Arc<Self>) -> Result<CaptureResult> {
        self.require_idle()?;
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

        let Some(quality) = select_quality(settings.desktop.quality, detection.selected) else {
            return Ok(CaptureResult::QualityRequired);
        };
        let task = self.begin(Task::Capture)?;
        let host = self.clone();
        let out = self.dir.join("diagnostics").join(format!(
            "rust-{}",
            chrono::Utc::now().format("%Y%m%d-%H%M%S-%f")
        ));
        tauri::async_runtime::spawn(async move {
            let worker = host.clone();
            let output = out.clone();
            let _ = host
                .run_task(task, Some(&out), move |flag| {
                    worker.collect_and_save(game, quality, &output, flag)
                })
                .await;
            let diagnostics = host.dir.join("diagnostics");
            let _ = tauri::async_runtime::spawn_blocking(move || {
                crate::retention::clean(&diagnostics, 5, 1024 * 1024 * 1024)
            })
            .await;
        });

        Ok(match quality {
            ResourceTier::Sd => CaptureResult::Sd,
            ResourceTier::Hd => CaptureResult::Hd,
            ResourceTier::Uhd => CaptureResult::Uhd,
        })
    }

    fn collect_and_save(
        &self,
        game: PathBuf,
        quality: ResourceTier,
        output: &Path,
        flag: Arc<AtomicBool>,
    ) -> Result<()> {
        let mut environment =
            environment::snapshot(&self.info(), &self.native, &game, Some(quality));
        if capture_client::applicable(&self.dir, &game) {
            environment["captureClientVersion"] = serde_json::json!(capture_client::VERSION);
        }
        if let Err(error) = storage::write(&output.join("environment.json"), &environment) {
            eprintln!("Failed to save capture environment: {error:#}");
        }
        let game = capture_client::launch_path(&self.dir, &game, &flag)?;
        let pending = collector::collect(&game, quality.as_str(), output, flag.clone(), |stage| {
            if !flag.load(Ordering::Relaxed) {
                self.progress(
                    match stage {
                        Stage::Starting => CollectionStage::Starting,
                        Stage::Login => CollectionStage::Login,
                        Stage::Reading => CollectionStage::Reading,
                    },
                    None,
                );
            }
        })?;
        let receipt = finish_capture(&self.dir, &flag, || {
            self.progress(CollectionStage::Closing, None);
            pending.close()
        })?;
        if let Some(receipt) = receipt {
            if receipt.achievements {
                self.refresh_history()?;
            }
            self.record_capture(receipt);
        }
        Ok(())
    }

    pub async fn prepare_sdk(self: &Arc<Self>) -> Result<bool> {
        let game = PathBuf::from(&self.settings.lock().unwrap().desktop.game_path);
        let task = self.begin(Task::PrepareSdk)?;
        let host = self.clone();
        self.run_task(task, None, move |flag| {
            capture_client::prepare(&host.dir, &game, &flag, |status| {
                let stage = if status.status == wuwa_protocol::SdkPhase::Downloading {
                    CollectionStage::WeGameDownloading
                } else {
                    CollectionStage::WeGamePreparing
                };
                host.progress(stage, Some(status))
            })
        })
        .await
    }

    pub async fn delete_sdk(self: &Arc<Self>) -> Result<()> {
        let game = PathBuf::from(&self.settings.lock().unwrap().desktop.game_path);
        let task = self.begin(Task::DeleteSdk)?;
        let dir = self.dir.clone();
        let success = self
            .run_task(task, None, move |_| capture_client::delete(&dir, &game))
            .await?;
        ensure!(success, "Capture environment deletion failed");
        Ok(())
    }
}

fn finish_capture(
    dir: &Path,
    cancelled: &AtomicBool,
    close: impl FnOnce() -> Result<AccountCapture>,
) -> Result<Option<CaptureReceipt>> {
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    // A failed close must leave both existing archives untouched.
    let captured = close()?;
    if cancelled.load(Ordering::Relaxed) {
        return Ok(None);
    }
    save_capture(dir, captured).map(Some)
}

fn save_capture(dir: &Path, captured: AccountCapture) -> Result<CaptureReceipt> {
    let achievements = captured
        .achievements
        .as_ref()
        .map(|a| storage::write_archive(dir, a))
        .transpose();
    let quests = captured
        .finished_quests
        .as_deref()
        .map(|ids| {
            storage::save_finished_quests(
                dir,
                &captured.uid,
                &captured.captured_at,
                &captured.fingerprint,
                ids,
            )
        })
        .transpose();
    let receipt = CaptureReceipt {
        uid: captured.uid,
        achievements: matches!(achievements, Ok(Some(()))),
        quests: matches!(quests, Ok(Some(()))),
    };
    if !receipt.achievements && !receipt.quests {
        achievements?;
        quests?;
        anyhow::bail!("no account data saved");
    }
    for error in [achievements.err(), quests.err()].into_iter().flatten() {
        eprintln!("Account archive save failed: {error:#}");
    }

    Ok(receipt)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn cancelled_or_failed_close_never_writes_archives() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let cancelled = AtomicBool::new(true);
        assert!(finish_capture(&dir, &cancelled, || panic!("unexpected close")).is_err());
        cancelled.store(false, Ordering::Relaxed);
        let failure = finish_capture(&dir, &cancelled, || {
            anyhow::bail!(wuwa_rust_probe::CaptureError::CloseFailed)
        })
        .unwrap_err();
        assert!(failure.is::<wuwa_rust_probe::CaptureError>());
        let receipt = finish_capture(&dir, &cancelled, || {
            cancelled.store(true, Ordering::Relaxed);
            Ok(AccountCapture {
                uid: "123".into(),
                captured_at: "2026-12-30T10:00:00Z".into(),
                fingerprint: "test".into(),
                achievements: None,
                finished_quests: Some(vec![1]),
            })
        })
        .unwrap();
        assert!(receipt.is_none());
        assert!(!dir.exists());
    }

    #[test]
    fn saves_each_archive_independently_and_reports_only_successes() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let at = "2026-12-30T10:00:00Z";
        let achievement = json!({"schemaVersion":3,"complete":true,"uid":"123","capturedAt":at,"count":0,"completedCount":0,"achievements":[],"starCount":3});
        let capture = |achievements, finished_quests| AccountCapture {
            uid: "123".into(),
            captured_at: at.into(),
            fingerprint: "test".into(),
            achievements,
            finished_quests,
        };
        let both = save_capture(&dir, capture(Some(achievement.clone()), Some(vec![1]))).unwrap();
        assert!(both.achievements && both.quests);
        let only_quests = save_capture(&dir, capture(Some(json!({})), Some(vec![2]))).unwrap();
        assert!(!only_quests.achievements && only_quests.quests);
        assert_eq!(storage::history(&dir).unwrap()[0].star_count, Some(3));
        let only_achievements =
            save_capture(&dir, capture(Some(achievement), Some(vec![]))).unwrap();
        assert!(only_achievements.achievements && !only_achievements.quests);
        assert_eq!(
            storage::quest_archives(&dir).unwrap()["uid:123"]["finishedQuestIds"],
            json!([2])
        );
        assert!(save_capture(&dir, capture(None, None)).is_err());
        assert!(save_capture(&dir, capture(Some(json!({})), Some(vec![]))).is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
