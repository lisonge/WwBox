use crate::{capture, game, memory};
use anyhow::{Context, Result, ensure};
use std::{
    fs,
    os::windows::io::AsRawHandle,
    path::Path,
    process::{Child, Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};

pub enum Stage {
    Starting,
    Login,
    Reading,
    Closing,
}

/// Launch and wait for synchronization. The caller controls the child lifetime.
pub fn start_session(
    executable: &Path,
    quality: &str,
    output: &Path,
    cancelled: &AtomicBool,
    progress: impl Fn(Stage),
) -> Result<Child> {
    game::ensure_not_running()?;
    let root = executable.parent().context("game directory")?;
    game::verify(root)?;
    ensure!(["sd", "hd", "uhd"].contains(&quality), "invalid quality");
    let package = game::package_type(root, quality)?;
    fs::create_dir_all(output)?;
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    progress(Stage::Starting);
    let bin = root.join("Client/Binaries/Win64");
    let mut child = Command::new(bin.join("Client-Win64-Shipping.exe"))
        .arg(format!("-krqlv={quality}"))
        .args(package.map(|package| format!("-krpkg={package}")))
        .current_dir(bin)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()?;
    let process = memory::Process::borrowed(child.as_raw_handle());
    let since = process.started()?;
    let started = Instant::now();
    progress(Stage::Login);
    loop {
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        ensure!(
            child.try_wait()?.is_none(),
            "game exited before synchronization"
        );
        ensure!(
            started.elapsed() < Duration::from_secs(900),
            "login timed out"
        );
        if game::log(root).is_ok_and(|log| game::synchronized(&log, &since)) {
            break;
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Ok(child)
}

/// The game handle stays in this process for the entire collection. Reopening it
/// with OpenProcess does not grant memory access on the protected game.
pub fn collect(
    executable: &Path,
    quality: &str,
    output: &Path,
    cancelled: Arc<AtomicBool>,
    progress: impl Fn(Stage),
) -> Result<serde_json::Value> {
    let mut child = start_session(executable, quality, output, &cancelled, &progress)?;
    let root = executable.parent().context("game directory")?;
    let process = memory::Process::borrowed(child.as_raw_handle());
    progress(Stage::Reading);
    let export = capture(child.id(), &process, root, output, cancelled.clone())?;
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    progress(Stage::Closing);
    if child.try_wait()?.is_none() {
        child.kill().context("closeFailed")?;
        child.wait().context("closeFailed")?;
    }
    Ok(export)
}
