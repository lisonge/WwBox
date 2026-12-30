mod collation;
pub mod collector;
pub mod game;
pub mod ipc;
pub mod memory;
pub mod nettrace;
pub mod replay;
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
    game::verify(root)?;
    let since = process.started()?;
    let uid = game::uid(&game::log(root)?, &since)?;
    let fingerprint = game::fingerprint(root)?;
    fs::create_dir_all(out)?;
    let mut log = fs::File::create(out.join("capture.log"))?;
    let (second, attempt) = retry_capture(&mut log, Duration::from_secs(2), |attempt, log| {
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        let run = out.join(format!("attempt-{attempt}"));
        fs::create_dir_all(&run)?;
        let heap = ipc::collect(
            pid,
            &run.join("heap.nettrace"),
            Duration::from_secs(60),
            cancelled.clone(),
        )
        .context("collect achievement heap")?;
        fs::write(run.join("objects.json"), serde_json::to_vec_pretty(&heap)?)?;
        let mut read = |snapshot| {
            read_snapshot(
                memory::Reader::new(process),
                pid,
                heap.objects[0].address,
                &run,
                ModelRead { attempt, snapshot },
                log,
            )
        };
        let first = read(1)?;
        std::thread::sleep(Duration::from_millis(1500));
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        let second = read(2)?;
        first.matches(&second)?;
        Ok((second, attempt))
    })?;
    ensure!(
        fingerprint == game::fingerprint(root)?,
        "game resources changed"
    );
    ensure!(
        uid == game::uid(&game::log(root)?, &since)?,
        "account changed"
    );
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    let export = second.export(&uid, &fingerprint);
    let temporary = out.join("achievements.tmp");
    fs::write(&temporary, serde_json::to_vec_pretty(&export)?)?;
    fs::rename(temporary, out.join("achievements.json"))?;
    println!(
        "Exported {} achievements; attempt {attempt}.",
        second.count()
    );
    Ok(export)
}

#[cfg(test)]
mod tests {
    use super::*;
    use memory::UnstableSnapshot;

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
