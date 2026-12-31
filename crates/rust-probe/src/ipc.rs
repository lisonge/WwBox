use crate::nettrace::{self, Heap, Target};
use anyhow::{Context, Result, ensure};
use std::{
    fs::{File, OpenOptions},
    io::{Read, Write},
    path::Path,
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
        mpsc,
    },
    thread,
    time::{Duration, Instant},
};

fn command(pid: u32, id: u8, payload: &[u8]) -> Result<(File, Vec<u8>)> {
    let mut pipe = OpenOptions::new()
        .read(true)
        .write(true)
        .open(format!(r"\\.\pipe\dotnet-diagnostic-{pid}"))
        .context("open game diagnostic pipe")?;
    let mut message = b"DOTNET_IPC_V1\0".to_vec();
    message.extend(u16::try_from(20 + payload.len())?.to_le_bytes());
    message.extend([2, id, 0, 0]);
    message.extend(payload);
    pipe.write_all(&message)?;
    let mut header = [0u8; 20];
    pipe.read_exact(&mut header)
        .with_context(|| format!("IPC command {id} response"))?;
    ensure!(&header[..14] == b"DOTNET_IPC_V1\0", "invalid IPC response");
    let size = u16::from_le_bytes([header[14], header[15]]) as usize;
    ensure!(size >= 20, "invalid IPC response size");
    let mut response = vec![0; size - 20];
    pipe.read_exact(&mut response)?;
    ensure!(
        header[16] == 255 && header[17] == 0,
        "IPC command {id} failed: {response:02x?}"
    );
    Ok((pipe, response))
}
fn string(b: &mut Vec<u8>, value: &str) {
    let chars: Vec<_> = value.encode_utf16().chain(Some(0)).collect();
    b.extend((chars.len() as u32).to_le_bytes());
    for c in chars {
        b.extend(c.to_le_bytes());
    }
}
fn start(pid: u32, provider: &str, keywords: u64, level: u32) -> Result<(File, u64)> {
    let mut p = Vec::new();
    p.extend(256u32.to_le_bytes());
    p.extend(1u32.to_le_bytes());
    p.push(0); // CollectTracing2: no rundown
    p.extend(1u32.to_le_bytes());
    p.extend(keywords.to_le_bytes());
    p.extend(level.to_le_bytes());
    string(&mut p, provider);
    p.extend(0u32.to_le_bytes());
    let (pipe, response) = command(pid, 3, &p)?;
    ensure!(response.len() == 8, "invalid session id");
    Ok((pipe, u64::from_le_bytes(response.try_into().unwrap())))
}
fn stop(pid: u32, id: u64) -> Result<()> {
    command(pid, 1, &id.to_le_bytes())?;
    Ok(())
}
struct Tee {
    pipe: File,
    file: Option<File>,
}
impl Read for Tee {
    fn read(&mut self, b: &mut [u8]) -> std::io::Result<usize> {
        let n = match self.pipe.read(b) {
            Err(e) if matches!(e.raw_os_error(), Some(109 | 233)) => 0,
            result => result?,
        };
        if let Some(file) = &mut self.file {
            file.write_all(&b[..n])?;
        }
        Ok(n)
    }
}
pub fn collect(
    pid: u32,
    output: &Path,
    timeout: Duration,
    cancelled: Arc<AtomicBool>,
) -> Result<Heap> {
    let heap = collect_account(pid, output, timeout, cancelled)?;
    ensure!(
        heap.objects.len() == 1,
        "expected one AchievementModel, found {}",
        heap.objects.len()
    );
    Ok(heap)
}

pub(crate) fn collect_account(
    pid: u32,
    output: &Path,
    timeout: Duration,
    cancelled: Arc<AtomicBool>,
) -> Result<Heap> {
    collect_model(pid, Some(output), timeout, cancelled, Target::Achievements)
}

/// A single in-memory diagnostic capture. Do not persist the heap for scale sampling.
pub fn world_map(pid: u32, cancelled: Arc<AtomicBool>) -> Result<nettrace::Object> {
    let mut heap = collect_model(
        pid,
        None,
        Duration::from_secs(60),
        cancelled,
        Target::WorldMap,
    )?;
    Ok(heap.objects.remove(0))
}

/// Collect the model and any matching UI from the same in-memory snapshot.
pub fn map_targets(pid: u32, cancelled: Arc<AtomicBool>) -> Result<nettrace::MapTargets> {
    collect_model(pid, None, Duration::from_secs(60), cancelled, Target::MapUi)?.into_map_targets()
}

fn collect_model(
    pid: u32,
    output: Option<&Path>,
    timeout: Duration,
    cancelled: Arc<AtomicBool>,
    target: Target,
) -> Result<Heap> {
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    // Match dotnet-gcdump's type cache flush before each heap collection.
    let (mut flush, id) = start(pid, "Microsoft-DotNETCore-SampleProfiler", 0, 4)?;
    let drain = thread::spawn(move || std::io::copy(&mut flush, &mut std::io::sink()));
    thread::sleep(Duration::from_millis(300));
    stop(pid, id).context("stop type flush")?;
    if let Err(e) = drain
        .join()
        .map_err(|_| anyhow::anyhow!("flush reader panicked"))?
        && !matches!(e.raw_os_error(), Some(109 | 233))
    {
        return Err(e.into());
    }
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    let file = output.map(File::create).transpose()?;
    let (pipe, id) = start(pid, "Microsoft-Windows-DotNETRuntime", 0x1980001, 5)?;
    let (tx, rx) = mpsc::channel();
    let parser = thread::spawn(move || {
        let result = nettrace::parse_model(Tee { pipe, file }, target, || {
            let _ = tx.send(());
        });
        let _ = tx.send(());
        result
    });
    let started = Instant::now();
    let mut timed_out = false;
    loop {
        if cancelled.load(Ordering::Relaxed) {
            break;
        }
        if started.elapsed() >= timeout {
            timed_out = true;
            break;
        }
        if rx
            .recv_timeout(Duration::from_millis(100).min(timeout.saturating_sub(started.elapsed())))
            .is_ok()
        {
            break;
        }
    }
    let stopped = stop(pid, id);
    let result = parser
        .join()
        .map_err(|_| anyhow::anyhow!("trace parser panicked"))?;
    stopped?;
    ensure!(!cancelled.load(Ordering::Relaxed), "cancelled");
    ensure!(!timed_out, "heap capture timed out");
    let heap = result?;
    ensure!(heap.pid == pid, "trace process mismatch");
    ensure!(
        heap.complete && heap.node_count > 0,
        "incomplete heap capture"
    );
    ensure!(
        matches!(target, Target::Achievements) || heap.objects.len() == 1,
        "expected one {}, found {}",
        target.model(),
        heap.objects.len()
    );
    Ok(heap)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn pre_cancel_does_not_connect_to_target() {
        let result = collect(
            0,
            Path::new("unused.nettrace"),
            Duration::from_secs(1),
            Arc::new(AtomicBool::new(true)),
        );
        assert_eq!(result.unwrap_err().to_string(), "cancelled");
    }
    #[test]
    fn repeated_capture_and_timeout_cleanup() {
        let pid = std::process::id();
        let server = diagnostic_fixture(pid);
        let out = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../artifacts/rust-lifecycle");
        std::fs::create_dir_all(&out).unwrap();
        let flag = Arc::new(AtomicBool::new(false));
        let error = collect(
            pid,
            &out.join("timeout.nettrace"),
            Duration::ZERO,
            flag.clone(),
        )
        .unwrap_err();
        assert_eq!(error.to_string(), "heap capture timed out");
        for i in 1..=2 {
            let heap = collect(
                pid,
                &out.join(format!("repeat-{i}.nettrace")),
                Duration::from_secs(10),
                flag.clone(),
            )
            .unwrap();
            assert_eq!(heap.objects.len(), 1);
        }
        server.join().unwrap();
    }

    // Real Windows pipe transport, with a deterministic Rust protocol peer.
    // Each capture opens a flush session and a heap session, then stops both.
    fn diagnostic_fixture(pid: u32) -> thread::JoinHandle<()> {
        use std::os::windows::io::{AsRawHandle, FromRawHandle};
        use windows_sys::Win32::{
            Foundation::{ERROR_PIPE_CONNECTED, INVALID_HANDLE_VALUE},
            System::Pipes::{ConnectNamedPipe, CreateNamedPipeW},
        };
        let name: Vec<_> = format!(r"\\.\pipe\dotnet-diagnostic-{pid}")
            .encode_utf16()
            .chain(Some(0))
            .collect();
        let pipes: Vec<File> = (0..12)
            .map(|_| {
                let handle = unsafe {
                    CreateNamedPipeW(name.as_ptr(), 3, 0, 255, 65536, 65536, 0, std::ptr::null())
                };
                assert_ne!(handle, INVALID_HANDLE_VALUE);
                unsafe { File::from_raw_handle(handle) }
            })
            .collect();
        thread::spawn(move || {
            let mut streams = std::collections::HashMap::new();
            let mut next = 0u64;
            for mut pipe in pipes {
                let connected =
                    unsafe { ConnectNamedPipe(pipe.as_raw_handle(), std::ptr::null_mut()) };
                assert!(
                    connected != 0
                        || std::io::Error::last_os_error().raw_os_error()
                            == Some(ERROR_PIPE_CONNECTED as i32)
                );
                let mut header = [0; 20];
                pipe.read_exact(&mut header).unwrap();
                assert_eq!(&header[..14], b"DOTNET_IPC_V1\0");
                assert_eq!(header[16], 2);
                let mut payload =
                    vec![0; u16::from_le_bytes([header[14], header[15]]) as usize - 20];
                pipe.read_exact(&mut payload).unwrap();
                let id = if header[17] == 3 {
                    next += 1;
                    next
                } else {
                    assert_eq!(header[17], 1);
                    u64::from_le_bytes(payload.try_into().unwrap())
                };
                let mut response = b"DOTNET_IPC_V1\0".to_vec();
                response.extend(28u16.to_le_bytes());
                response.extend([255, 0, 0, 0]);
                response.extend(id.to_le_bytes());
                pipe.write_all(&response).unwrap();
                if header[17] == 3 {
                    if id.is_multiple_of(2) && id != 2 {
                        pipe.write_all(&nettrace::tests::fixture_for_pid(true, 0, pid))
                            .unwrap();
                    }
                    streams.insert(id, pipe);
                } else {
                    let mut stream = streams.remove(&id).unwrap();
                    if id == 2 {
                        stream
                            .write_all(&nettrace::tests::fixture_for_pid(true, 0, pid))
                            .unwrap();
                    }
                }
            }
            assert!(streams.is_empty());
        })
    }
}
