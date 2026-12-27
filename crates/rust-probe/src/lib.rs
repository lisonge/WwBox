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
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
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
    let mut last_error = None;
    for attempt in 1..=8 {
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        let run = out.join(format!("attempt-{attempt}"));
        fs::create_dir_all(&run)?;
        let result = (|| -> Result<_> {
            let heap = ipc::collect(
                pid,
                &run.join("heap.nettrace"),
                Duration::from_secs(60),
                cancelled.clone(),
            )
            .context("collect achievement heap")?;
            fs::write(run.join("objects.json"), serde_json::to_vec_pretty(&heap)?)?;
            let mut first_reader = memory::Reader::new(process);
            let first = first_reader.snapshot(pid, heap.objects[0].address);
            fs::write(
                run.join("first-memory.json"),
                serde_json::to_vec(&first_reader.reads)?,
            )?;
            let first = first.context("read achievement model")?;
            fs::write(run.join("first.json"), serde_json::to_vec_pretty(&first)?)?;
            std::thread::sleep(Duration::from_millis(1500));
            ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
            let mut second_reader = memory::Reader::new(process);
            let second = second_reader.snapshot(pid, heap.objects[0].address);
            fs::write(
                run.join("second-memory.json"),
                serde_json::to_vec(&second_reader.reads)?,
            )?;
            let second = second.context("read achievement model")?;
            fs::write(run.join("second.json"), serde_json::to_vec_pretty(&second)?)?;
            first.matches(&second)?;
            Ok(second)
        })();
        match result {
            Ok(second) => {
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
                return Ok(export);
            }
            Err(e) => {
                let message = format!("{e:#}");
                let retry = message.contains("changed") || message.contains("model moved");
                eprintln!("Attempt {attempt}: {e:#}");
                if !retry {
                    return Err(e);
                }
                last_error = Some(e);
            }
        }
        std::thread::sleep(Duration::from_secs(2));
    }
    Err(last_error.context("no capture attempt")?)
}
