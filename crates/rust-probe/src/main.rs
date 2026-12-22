use anyhow::{Context, Result, bail, ensure};
use std::{
    fs,
    os::windows::io::AsRawHandle,
    path::PathBuf,
    process::{Command, Stdio},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use wuwa_rust_probe::{capture, game, ipc, memory, nettrace};

fn main() {
    if let Err(e) = run() {
        eprintln!("{e:#}");
        std::process::exit(1);
    }
}
fn run() -> Result<()> {
    let args: Vec<_> = std::env::args().skip(1).collect();
    let Some(cmd) = args.first() else {
        bail!(
            "usage: wuwa-rust-probe launch GAME_EXE QUALITY OUT | capture PID OUT GAME_EXE | heap PID OUT | parse FILE | fingerprint-parts GAME_EXE | replay FIRST SECOND UID FINGERPRINT OUT"
        );
    };
    let cancelled = Arc::new(AtomicBool::new(false));
    let flag = cancelled.clone();
    ctrlc::set_handler(move || flag.store(true, Ordering::Relaxed))?;
    match cmd.as_str() {
        "verify-capture" => {
            ensure!(args.len() == 2, "verify-capture DIRECTORY");
            wuwa_rust_probe::replay::verify(std::path::Path::new(&args[1]))?;
        }
        "replay" => {
            ensure!(
                args.len() == 6,
                "replay FIRST_JSON SECOND_JSON UID FINGERPRINT OUT"
            );
            let first: memory::Snapshot = serde_json::from_slice(&fs::read(&args[1])?)?;
            let second: memory::Snapshot = serde_json::from_slice(&fs::read(&args[2])?)?;
            first.matches(&second)?;
            ensure!(
                !args[3].is_empty() && args[3].bytes().all(|b| b.is_ascii_digit()),
                "invalid UID"
            );
            ensure!(
                args[4].len() == 64 && args[4].bytes().all(|b| b.is_ascii_hexdigit()),
                "invalid resource fingerprint"
            );
            let out = PathBuf::from(&args[5]);
            fs::create_dir_all(&out)?;
            fs::write(
                out.join("achievements.json"),
                serde_json::to_vec_pretty(&second.export(&args[3], &args[4]))?,
            )?;
            println!(
                "Replayed {} achievements from saved snapshots.",
                second.count()
            );
        }
        "fingerprint-parts" => {
            ensure!(args.len() == 2, "fingerprint-parts GAME_EXE");
            let game = PathBuf::from(&args[1]);
            println!(
                "{}",
                serde_json::to_string(&game::fingerprint_parts(
                    game.parent().context("game directory")?
                )?)?
            );
        }
        "heap" => {
            ensure!(args.len() == 3, "heap PID OUT");
            let out = PathBuf::from(&args[2]);
            fs::create_dir_all(&out)?;
            let heap = ipc::collect(
                args[1].parse()?,
                &out.join("heap.nettrace"),
                Duration::from_secs(60),
                cancelled,
            )?;
            fs::write(out.join("objects.json"), serde_json::to_vec_pretty(&heap)?)?;
            println!(
                "Captured {} nodes, {} types",
                heap.node_count, heap.type_count
            );
        }
        "parse" => {
            ensure!(args.len() == 2, "parse FILE");
            let heap = nettrace::parse(std::io::BufReader::new(fs::File::open(&args[1])?), || {})?;
            println!("{}", serde_json::to_string_pretty(&heap)?);
        }
        "capture" => {
            ensure!(args.len() == 4, "capture PID OUT GAME_EXE");
            let out = PathBuf::from(&args[2]);
            fs::create_dir_all(&out)?;
            let pid = args[1].parse()?;
            let process = memory::Process::open(pid)?;
            let game = PathBuf::from(&args[3]);
            capture(
                pid,
                &process,
                game.parent().context("game directory")?,
                &out,
                cancelled,
            )?;
        }
        "launch" => {
            ensure!(args.len() == 4, "launch GAME_EXE QUALITY OUT");
            game::ensure_not_running()?;
            let game = PathBuf::from(&args[1]);
            let root = game.parent().context("game directory")?;
            let bin = root.join("Client/Binaries/Win64");
            game::verify(root)?;
            ensure!(
                ["sd", "hd", "uhd"].contains(&args[2].as_str()),
                "quality must be sd/hd/uhd"
            );
            let out = PathBuf::from(&args[3]);
            fs::create_dir_all(&out)?;
            let package_type = game::package_type(root, &args[2])?
                .context("missing package type; launch once using the official launcher")?;
            println!("Launching with -krqlv={} -krpkg={package_type}", args[2]);
            let mut child = Command::new(bin.join("Client-Win64-Shipping.exe"))
                .arg(format!("-krqlv={}", args[2]))
                .arg(format!("-krpkg={package_type}"))
                .current_dir(&bin)
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()?;
            let process = memory::Process::borrowed(child.as_raw_handle());
            fs::write(out.join("pid.txt"), child.id().to_string())?;
            println!(
                "Game started: {}. Log in; waiting for achievement synchronization.",
                child.id()
            );
            let start = Instant::now();
            let since = process.started()?;
            loop {
                ensure!(
                    !cancelled.load(Ordering::Relaxed),
                    "cancelled; game left running"
                );
                ensure!(
                    child.try_wait()?.is_none(),
                    "game exited before synchronization"
                );
                ensure!(
                    start.elapsed() < Duration::from_secs(900),
                    "login timed out; game left running"
                );
                if game::log(root).is_ok_and(|log| game::synchronized(&log, &since)) {
                    break;
                }
                std::thread::sleep(Duration::from_secs(1));
            }
            println!("Synchronized; collecting heap events.");
            capture(child.id(), &process, root, &out, cancelled)?;
            println!("Capture finished; game left running for comparison.");
        }
        _ => bail!("unknown command {cmd}"),
    }
    Ok(())
}
