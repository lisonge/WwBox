mod error;
pub use error::CaptureError;
mod collation;
pub mod collector;
pub mod game;
pub mod ipc;
pub mod memory;
pub mod nettrace;
pub mod replay;
pub mod token;
use anyhow::{Context, Result, ensure};
use std::{
    fs,
    io::Write,
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};

#[derive(Debug)]
pub struct ModelRead {
    pub attempt: u32,
    pub snapshot: u8,
}

impl std::fmt::Display for ModelRead {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(
            f,
            "read achievement model (attempt {}, snapshot {})",
            self.attempt, self.snapshot
        )
    }
}

#[derive(Debug)]
pub struct UnstableCapture {
    pub attempts: u32,
}

impl std::fmt::Display for UnstableCapture {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "no stable snapshot after {} attempts", self.attempts)
    }
}

fn retry_capture<T>(
    log: &mut dyn Write,
    delay: Duration,
    mut run: impl FnMut(u32, &mut dyn Write) -> Result<T>,
) -> Result<T> {
    const MAX_ATTEMPTS: u32 = 8;
    let mut attempt = 1;
    loop {
        let error = match run(attempt, log) {
            Ok(value) => return Ok(value),
            Err(error) => error,
        };
        eprintln!("Attempt {attempt}: {error:#}");
        if !error.is::<memory::UnstableSnapshot>() {
            return Err(error);
        }
        writeln!(log, "Attempt {attempt}: unstable snapshot: {error:#}")?;
        if attempt == MAX_ATTEMPTS {
            return Err(error).context(UnstableCapture { attempts: attempt });
        }
        std::thread::sleep(delay);
        attempt += 1;
    }
}

fn read_snapshot(
    mut reader: memory::Reader<'_>,
    pid: u32,
    address: u64,
    run: &Path,
    context: ModelRead,
    log: &mut dyn Write,
) -> Result<memory::Snapshot> {
    let name = if context.snapshot == 1 {
        "first"
    } else {
        "second"
    };
    let result = reader.snapshot(pid, address);
    for warning in &reader.warnings {
        writeln!(log, "Warning: {context}: {warning}")?;
    }
    fs::write(
        run.join(format!("{name}-memory.json")),
        serde_json::to_vec(&reader.reads)?,
    )?;
    let snapshot = result.context(context)?;
    fs::write(
        run.join(format!("{name}.json")),
        serde_json::to_vec_pretty(&snapshot)?,
    )?;
    Ok(snapshot)
}

pub fn capture(
    pid: u32,
    process: &memory::Process,
    root: &Path,
    out: &Path,
    cancelled: Arc<AtomicBool>,
) -> Result<serde_json::Value> {
    capture_account(pid, process, root, out, cancelled, false)?
        .achievements
        .context("missing achievement capture")
}

pub struct AccountCapture {
    pub uid: String,
    pub captured_at: String,
    pub fingerprint: String,
    pub achievements: Option<serde_json::Value>,
    pub finished_quests: Option<Vec<i32>>,
}

fn stable_quests(
    first: Result<std::collections::BTreeSet<i32>>,
    second: Result<std::collections::BTreeSet<i32>>,
) -> Result<Vec<i32>> {
    let first = first?;
    ensure!(
        first == second?,
        memory::UnstableSnapshot("finished quests changed")
    );
    Ok(first.into_iter().collect())
}

pub(crate) fn capture_account(
    pid: u32,
    process: &memory::Process,
    root: &Path,
    out: &Path,
    cancelled: Arc<AtomicBool>,
    include_quests: bool,
) -> Result<AccountCapture> {
    game::verify(root)?;
    let since = process.started()?;
    let uid = game::uid(&game::log(root)?, &since)?;
    let fingerprint = game::fingerprint(root)?;
    fs::create_dir_all(out)?;
    let mut log = fs::File::create(out.join("capture.log"))?;

    let mut quests_ready = false;
    if include_quests {
        let start = std::time::Instant::now();
        loop {
            ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
            if game::quests_synchronized(&game::log(root)?, &since) {
                quests_ready = true;
                break;
            }
            if start.elapsed() >= Duration::from_secs(12) {
                writeln!(
                    log,
                    "Quest sync marker missing, retaining previous quest archive"
                )?;
                break;
            }
            std::thread::sleep(Duration::from_millis(250));
        }
    }
    let mut stable_ids = None;
    let result = retry_capture(&mut log, Duration::from_secs(2), |attempt, log| {
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        let run = out.join(format!("attempt-{attempt}"));
        fs::create_dir_all(&run)?;
        let heap = ipc::collect_account(
            pid,
            &run.join("heap.nettrace"),
            Duration::from_secs(60),
            cancelled.clone(),
        )
        .context(CaptureError::HeapFailed)?;
        fs::write(run.join("objects.json"), serde_json::to_vec_pretty(&heap)?)?;
        let address = if quests_ready {
            match heap.quest_model() {
                Ok(addr) => Some(addr),
                Err(error) => {
                    writeln!(log, "Quest model unavailable: {error:#}")?;
                    None
                }
            }
        } else {
            None
        };
        let mut read = |snapshot| {
            let achievement = match heap.objects.as_slice() {
                [object] => read_snapshot(
                    memory::Reader::new(process),
                    pid,
                    object.address,
                    &run,
                    ModelRead { attempt, snapshot },
                    log,
                ),
                objects => Err(anyhow::anyhow!(
                    "expected one AchievementModel, found {}",
                    objects.len()
                )),
            };
            let quests = address.map(|addr| memory::Reader::new(process).finished_quests(addr));
            (achievement, quests)
        };
        let (a, q1) = read(1);
        std::thread::sleep(Duration::from_millis(1500));
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        let (b, q2) = read(2);
        if let (Some(first), Some(second)) = (q1, q2) {
            match stable_quests(first, second) {
                Ok(ids) => {
                    writeln!(log, "Stable quest snapshots: {} finished", ids.len())?;
                    stable_ids = Some(ids);
                }
                Err(error) => writeln!(log, "Quest snapshots unavailable: {error:#}")?,
            }
        }
        let second = b?;
        a?.matches(&second)?;
        Ok((second, attempt))
    });
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    let achievement = match result {
        Ok(pair) => Some(pair),
        Err(error) if stable_ids.is_some() => {
            writeln!(log, "Achievement capture failed: {error:#}")?;
            None
        }
        Err(error) => return Err(error),
    };
    ensure!(
        fingerprint == game::fingerprint(root)?,
        CaptureError::ResourcesChanged
    );
    ensure!(
        uid == game::uid(&game::log(root)?, &since)?,
        CaptureError::AccountChanged
    );
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    let achievements = if let Some((second, attempt)) = achievement {
        let export = second.export(&uid, &fingerprint);
        let temporary = out.join("achievements.tmp");
        fs::write(&temporary, serde_json::to_vec_pretty(&export)?)?;
        fs::rename(temporary, out.join("achievements.json"))?;
        println!(
            "Exported {} achievements; attempt {attempt}.",
            second.count()
        );
        Some(export)
    } else {
        None
    };
    let captured_at = achievements
        .as_ref()
        .and_then(|a| a["capturedAt"].as_str())
        .map(str::to_owned)
        .unwrap_or_else(|| chrono::Utc::now().to_rfc3339());
    Ok(AccountCapture {
        uid,
        captured_at,
        fingerprint,
        achievements,
        finished_quests: stable_ids,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use memory::UnstableSnapshot;

    #[test]
    fn only_matching_quest_snapshots_are_accepted() {
        assert_eq!(
            stable_quests(Ok([2, 1].into()), Ok([1, 2].into())).unwrap(),
            vec![1, 2]
        );
        assert!(stable_quests(Ok([1].into()), Ok([2].into())).is_err());
        assert!(stable_quests(Ok([1].into()), Err(anyhow::anyhow!("missing"))).is_err());
    }

    #[test]
    fn retries_only_snapshot_instability_and_logs_recovery() {
        let mut log = Vec::new();
        let attempt = retry_capture(&mut log, Duration::ZERO, |attempt, _| {
            if attempt == 1 {
                return Err(anyhow::anyhow!(UnstableSnapshot("empty dictionary")))
                    .context("AchievementMap")
                    .context(ModelRead {
                        attempt,
                        snapshot: 1,
                    });
            }
            Ok(attempt)
        })
        .unwrap();
        assert_eq!(attempt, 2);
        let log = String::from_utf8(log).unwrap();
        assert!(log.contains("attempt 1, snapshot 1"));
        assert!(log.contains("AchievementMap: empty dictionary"));

        for reason in [
            "account changed",
            "game resources changed",
            "missing field Id",
            "cancelled",
        ] {
            let error = retry_capture::<()>(&mut Vec::new(), Duration::ZERO, |attempt, _| {
                assert_eq!(attempt, 1);
                anyhow::bail!(reason)
            })
            .unwrap_err();
            assert_eq!(error.to_string(), reason);
        }
    }

    #[test]
    fn retries_exhausted_preserve_last_error_and_attempt_count() {
        let mut log = Vec::new();
        let error = retry_capture::<()>(&mut log, Duration::ZERO, |attempt, _| {
            let reason = if attempt == 8 {
                "achievement snapshots differ"
            } else {
                "dictionary changed"
            };
            anyhow::bail!(UnstableSnapshot(reason))
        })
        .unwrap_err();
        assert_eq!(error.downcast_ref::<UnstableCapture>().unwrap().attempts, 8);
        assert!(format!("{error:#}").ends_with("achievement snapshots differ"));
        assert_eq!(String::from_utf8(log).unwrap().lines().count(), 8);
    }
}
