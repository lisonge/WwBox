use crate::{AccountCapture, CaptureError, capture_account, game, memory};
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
    let mut window_seen = false;
    loop {
        ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
        ensure!(child.try_wait()?.is_none(), CaptureError::GameExited);
        ensure!(
            started.elapsed() < Duration::from_secs(900),
            if window_seen {
                CaptureError::LoginTimeout
            } else {
                CaptureError::WindowTimeout
            }
        );
        if game::log(root).is_ok_and(|log| game::synchronized(&log, &since)) {
            break;
        }
        if !window_seen && game::has_visible_main_window(child.id()) {
            window_seen = true;
            progress(Stage::Login);
        }
        std::thread::sleep(Duration::from_millis(500));
    }
    Ok(child)
}

/// Keep the original child handle until the host requests closure.
/// Dropping a pending capture leaves the game running.
#[must_use]
pub struct PendingCapture {
    child: Child,
    account: AccountCapture,
}

impl PendingCapture {
    pub fn close(mut self) -> Result<AccountCapture> {
        if self.child.try_wait()?.is_none() {
            self.child.kill().context(CaptureError::CloseFailed)?;
            self.child.wait().context(CaptureError::CloseFailed)?;
        }
        Ok(self.account)
    }
}

pub fn collect(
    executable: &Path,
    quality: &str,
    output: &Path,
    cancelled: Arc<AtomicBool>,
    progress: impl Fn(Stage),
) -> Result<PendingCapture> {
    let child = start_session(executable, quality, output, &cancelled, &progress)?;
    let root = executable.parent().context("game directory")?;
    let process = memory::Process::borrowed(child.as_raw_handle());
    progress(Stage::Reading);
    let account = capture_account(child.id(), &process, root, output, cancelled, true)?;
    Ok(PendingCapture { child, account })
}
