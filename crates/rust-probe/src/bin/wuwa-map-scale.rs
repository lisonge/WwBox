mod diagnostics;

use anyhow::{Context, Result, bail, ensure};
use chrono::Local;
use std::{
    fs::File,
    io::{BufReader, Write},
    mem::size_of,
    os::windows::io::{FromRawHandle, OwnedHandle},
    path::{Path, PathBuf},
    sync::{
        Arc,
        atomic::{AtomicBool, Ordering},
    },
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::{INVALID_HANDLE_VALUE, POINT, RECT},
    Graphics::Gdi::ScreenToClient,
    System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    },
    UI::{
        HiDpi::{DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, SetThreadDpiAwarenessContext},
        WindowsAndMessaging::{
            GetClientRect, GetCursorPos, GetForegroundWindow, GetWindowThreadProcessId,
        },
    },
};
use wuwa_rust_probe::{
    collector, ipc,
    memory::{self, MapFrame, MapUiFrame},
    nettrace,
};

const USAGE: &str = "wuwa-map-scale [--ui] [--seconds N] | --attach [--pid N] [--ui] [--seconds N] | [--ui] --check-trace FILE ... | --check-privileges\n--attach enables SeDebugPrivilege and reads an already running game without launching it.\n--check-privileges only reports this process token. It does not launch or access the game.\nClose the game before live sampling. With --ui, open the full map and press Enter to capture.\nPress Ctrl+C to stop sampling. The game stays open.";

fn main() {
    if let Err(error) = run() {
        eprintln!("MapScale: {error:#}");
        std::process::exit(1);
    }
}

fn run() -> Result<()> {
    let args: Vec<_> = if cfg!(feature = "uac-attach") && std::env::args().len() == 1 {
        vec!["--attach".to_owned(), "--seconds".to_owned(), "10".to_owned()]
    } else {
        std::env::args().skip(1).collect()
    };
    if args == ["--check-privileges"] {
        let path = std::env::current_exe()?.with_file_name(format!(
            "map-privileges-{}.log",
            Local::now().format("%Y%m%d-%H%M%S-%3f")
        ));
        let mut log = File::create_new(&path)?;
        println!("Diagnostics: {}", path.display());
        return log_token(&mut log, "self-check");
    }
    if args.first().is_some_and(|arg| arg == "--attach") {
        let mut ui = false;
        let mut seconds = 5u64;
        let mut pid = None;
        let attach_args: Vec<&str> = args[1..].iter().map(String::as_str).collect();
        let mut rest = attach_args.as_slice();
        loop {
            match rest {
                [] => break,
                ["--ui", tail @ ..] => {
                    ui = true;
                    rest = tail;
                }
                ["--pid", value, tail @ ..] => {
                    pid = Some(value.parse::<u32>()?);
                    rest = tail;
                }
                ["--seconds", value, tail @ ..] => {
                    seconds = value.parse::<u64>()?;
                    rest = tail;
                }
                _ => bail!(USAGE),
            }
        }
        ensure!(seconds > 0, "Expected a positive number of seconds");
        return run_attach(pid, seconds, ui);
    }
    let (ui, args) = match args.as_slice() {
        [flag, rest @ ..] if flag == "--ui" => (true, rest),
        args => (false, args),
    };
    let seconds = match args {
        [] => None,
        [flag] if flag == "--help" || flag == "-h" => {
            println!("{USAGE}");
            return Ok(());
        }
        [flag, count] if flag == "--seconds" => {
            let n = count.parse::<u64>()?;
            ensure!(n > 0, "Expected a positive number of seconds");
            Some(n)
        }
        [flag, paths @ ..] if flag == "--check-trace" && !paths.is_empty() => {
            for path in paths {
                let file = BufReader::new(File::open(path)?);
                if ui {
                    let targets = nettrace::map_targets(file).with_context(|| path.clone())?;
                    println!("{path}: {}", describe_ui(targets.ui.as_ref()));
                } else {
                    nettrace::check_world_map(file).with_context(|| path.clone())?;
                }
            }
            println!(
                "Found one WorldMapModel in each of {} traces. No live values tested.",
                paths.len()
            );
            return Ok(());
        }
        _ => bail!(USAGE),
    };
    let csv = std::env::current_exe()?.with_file_name(format!(
        "map-scale-{}.csv",
        Local::now().format("%Y%m%d-%H%M%S-%3f")
    ));
    let path = csv.with_extension("log");
    let mut log = File::create_new(&path)?;
    println!("Diagnostics: {}", path.display());
    let _ = log_token(&mut log, "startup");
    let result = run_live(&csv, &mut log, seconds, ui);
    let _ = log_token(&mut log, "finish");
    if let Err(error) = &result {
        writeln!(log, "Failed: {error:#}")?;
    }
    result
}

fn log_token(log: &mut File, stage: &str) -> Result<()> {
    let status = diagnostics::token_status();
    let message = match &status {
        Ok(s) => format!("Process token [{stage}] {s}"),
        Err(e) => format!("Process token [{stage}] query failed: {e:#}"),
    };
    println!("{message}");
    writeln!(log, "{message}")?;
    status.map(|_| ())
}

fn log_line(log: &mut File, message: &str) -> Result<()> {
    println!("{message}");
    writeln!(log, "{message}")?;
    Ok(())
}

fn find_game_pid() -> Result<u32> {
    let snapshot = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    ensure!(
        !std::ptr::eq(snapshot, INVALID_HANDLE_VALUE),
        "CreateToolhelp32Snapshot: {}",
        std::io::Error::last_os_error()
    );
    let _owned = unsafe { OwnedHandle::from_raw_handle(snapshot) };
    let mut entry = PROCESSENTRY32W {
        dwSize: size_of::<PROCESSENTRY32W>() as u32,
        ..Default::default()
    };
    let mut matches = Vec::new();
    let mut ok = unsafe { Process32FirstW(snapshot, &mut entry) } != 0;
    while ok {
        let name = String::from_utf16_lossy(&entry.szExeFile)
            .trim_end_matches('\0')
            .to_owned();
        if name.eq_ignore_ascii_case("Client-Win64-Shipping.exe") {
            matches.push(entry.th32ProcessID);
        }
        ok = unsafe { Process32NextW(snapshot, &mut entry) } != 0;
    }
    ensure!(
        matches.len() == 1,
        "Expected one running Client-Win64-Shipping.exe, found {}",
        matches.len()
    );
    Ok(matches[0])
}

fn run_attach(pid: Option<u32>, seconds: u64, ui: bool) -> Result<()> {
    let csv = std::env::current_exe()?.with_file_name(format!(
        "map-attach-{}.csv",
        Local::now().format("%Y%m%d-%H%M%S-%3f")
    ));
    let path = csv.with_extension("log");
    let mut log = File::create_new(&path)?;
    println!("Diagnostics: {}", path.display());
    let outcome = run_attach_inner(&csv, &mut log, pid, seconds, ui);
    match &outcome {
        Ok(()) => log_line(&mut log, "ATTACH_RESULT: SUCCESS")?,
        Err(error) => log_line(&mut log, &format!("ATTACH_RESULT: FAILED: {error:#}"))?,
    }
    outcome
}

fn run_attach_inner(
    csv: &Path,
    log: &mut File,
    pid: Option<u32>,
    seconds: u64,
    ui: bool,
) -> Result<()> {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    ctrlc::set_handler(move || flag.store(true, Ordering::Relaxed))?;
    log_line(log, &format!("Process token [before-enable] {}", diagnostics::token_status()?))?;
    log_line(log, &diagnostics::enable_debug_privilege()?)?;
    log_line(log, &format!("Process token [after-enable] {}", diagnostics::token_status()?))?;
    let pid = match pid {
        Some(pid) => pid,
        None => find_game_pid()?,
    };
    log_line(log, &format!("Attaching to existing game PID {pid}."))?;
    let process = memory::Process::open(pid).context("Cannot open game for reading")?;
    let started = process.started().context("GetProcessTimes failed")?;
    log_line(log, &format!("OpenProcess succeeded; game started {started}."))?;
    println!("Collecting one diagnostic snapshot. This can briefly pause the game.");
    log_line(log, "Collecting diagnostic snapshot from existing game.")?;
    let (model, targets) = if ui {
        let targets = ipc::map_targets(pid, stop.clone()).context("Map UI lookup failed")?;
        let summary = describe_ui(targets.ui.as_ref());
        log_line(log, &summary)?;
        (targets.model, targets.ui)
    } else {
        (
            ipc::world_map(pid, stop.clone()).context("WorldMapModel lookup failed")?,
            None,
        )
    };
    log_line(log, "Found one WorldMapModel. Starting 1 Hz sampling.")?;
    let mut reader = memory::Reader::new(&process);
    let mut file = File::create_new(csv).context("Cannot create sample CSV")?;
    println!(
        "Sampling at 1 Hz. Ctrl+C stops sampling. CSV: {}",
        csv.display()
    );
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let (samples, changes) = sample(
        &mut file,
        || {
            let frame = reader.map_frame(&model)?;
            let ui_frame = targets.as_ref().map(|ui| reader.map_ui_frame(ui));
            Ok((frame, game_cursor(pid), ui_frame))
        },
        &stop,
        Some(seconds),
        ui,
    )?;
    log_line(
        log,
        &format!(
            "Samples: {samples}, scale changes: {changes}, cancelled: {}",
            stop.load(Ordering::Relaxed)
        ),
    )
}

fn local_game() -> Result<(PathBuf, &'static str)> {
    let root = PathBuf::from(std::env::var_os("ProgramFiles").context("Missing ProgramFiles")?)
        .join("Wuthering Waves/Wuthering Waves Game");
    let game = root.join("Wuthering Waves.exe");
    ensure!(
        game.is_file(),
        "Game executable missing: {}",
        game.display()
    );
    let content = root.join("Client/Content");
    let mut tiers = ["sd", "hd", "uhd"].into_iter().filter(|tier| {
        std::fs::read_dir(content.join(tier.to_ascii_uppercase())).is_ok_and(|files| {
            files.flatten().any(|file| {
                let path = file.path();
                path.extension().is_some_and(|ext| ext == "pak")
                    && path.with_extension("sig").is_file()
            })
        })
    });
    let quality = tiers.next().context("No installed resource tier")?;
    ensure!(tiers.next().is_none(), "Multiple installed resource tiers");
    Ok((game, quality))
}

fn describe_ui(ui: Option<&nettrace::MapUiTargets>) -> String {
    let Some(ui) = ui else {
        return "No unique linked world-map UI".to_owned();
    };
    let [movement, entity, view, tiles] = ui.vectors.each_ref().map(Vec::len);
    format!(
        "Linked UI: movement={movement} entity={entity} view={view} tiles={tiles} properties={}",
        ui.properties.len()
    )
}

fn wait_for_map(
    child: &mut std::process::Child,
    csv: &Path,
    log: &mut File,
    stop: &AtomicBool,
    enter: &AtomicBool,
    attempt: usize,
) -> Result<()> {
    let ready = csv.with_extension(format!("ready-{attempt}"));
    let prompt = format!(
        "Open the full map. Press Enter or create {} to capture.",
        ready.display()
    );
    println!("{prompt}");
    writeln!(log, "{prompt}")?;
    while !enter.swap(false, Ordering::Relaxed) && !ready.is_file() {
        ensure!(!stop.load(Ordering::Relaxed), "cancelled");
        ensure!(child.try_wait()?.is_none(), "Game exited");
        std::thread::sleep(Duration::from_millis(200));
    }
    Ok(())
}

fn run_live(csv: &Path, log: &mut File, seconds: Option<u64>, ui: bool) -> Result<()> {
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    ctrlc::set_handler(move || flag.store(true, Ordering::Relaxed))?;
    let (game, quality) = local_game()?;
    writeln!(log, "Starting game with installed tier {quality}.")?;
    let mut child = collector::start_session(
        &game,
        quality,
        csv.parent().context("Missing output directory")?,
        &stop,
        |stage| match stage {
            collector::Stage::Starting => println!("Starting game ({quality})."),
            collector::Stage::Login => {
                println!("Log in and enter the world. Waiting for synchronization.")
            }
            _ => {}
        },
    )
    .context("Game startup or login failed")?;
    writeln!(log, "Login synchronized. Checking read access.")?;
    let _ = log_token(log, "before-open");
    let process = memory::Process::open(child.id()).context("Cannot open game for reading")?;
    let (model, targets) = if ui {
        let enter = Arc::new(AtomicBool::new(false));
        let flag = enter.clone();
        std::thread::spawn(move || {
            for _ in std::io::stdin().lines().map_while(Result::ok) {
                flag.store(true, Ordering::Relaxed);
            }
        });
        let mut attempt = 1;
        loop {
            wait_for_map(&mut child, csv, log, &stop, &enter, attempt)?;
            println!("Collecting a diagnostic snapshot. This can briefly pause the game.");
            writeln!(log, "Collecting map UI snapshot {attempt}.")?;
            let targets = ipc::map_targets(child.id(), stop.clone())?;
            let summary = describe_ui(targets.ui.as_ref());
            writeln!(log, "{summary}")?;
            println!("{summary}");
            if targets.ui.is_some() {
                break (targets.model, targets.ui);
            }
            attempt += 1;
        }
    } else {
        println!("Collecting one diagnostic snapshot. This can briefly pause the game.");
        writeln!(log, "Game verified. Collecting diagnostic snapshot.")?;
        (
            ipc::world_map(child.id(), stop.clone()).context("WorldMapModel lookup failed")?,
            None,
        )
    };
    writeln!(log, "Found one WorldMapModel. Starting 1 Hz sampling.")?;
    let _ = log_token(log, "before-sampling");
    let mut reader = memory::Reader::new(&process);
    let mut file = File::create_new(csv).context("Cannot create sample CSV")?;
    println!(
        "Sampling at 1 Hz. Ctrl+C stops sampling. CSV: {}",
        csv.display()
    );
    unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let (samples, changes) = sample(
        &mut file,
        || {
            ensure!(child.try_wait()?.is_none(), "Game exited");
            let frame = reader.map_frame(&model)?;
            let ui = targets.as_ref().map(|ui| reader.map_ui_frame(ui));
            Ok((frame, game_cursor(child.id()), ui))
        },
        &stop,
        seconds,
        ui,
    )?;
    let summary = format!(
        "Samples: {samples}, scale changes: {changes}, cancelled: {}",
        stop.load(Ordering::Relaxed)
    );
    writeln!(log, "{summary}")?;
    println!("{summary}");
    Ok(())
}

// Cursor data is only meaningful over the foreground game's client area.
fn game_cursor(pid: u32) -> Option<[i32; 4]> {
    let mut owner = 0;
    let mut client = RECT::default();
    let mut point = POINT::default();
    unsafe {
        let window = GetForegroundWindow();
        if window.is_null()
            || GetWindowThreadProcessId(window, &mut owner) == 0
            || owner != pid
            || GetClientRect(window, &mut client) == 0
            || GetCursorPos(&mut point) == 0
            || ScreenToClient(window, &mut point) == 0
        {
            return None;
        }
    }
    ((0..client.right).contains(&point.x) && (0..client.bottom).contains(&point.y)).then_some([
        point.x,
        point.y,
        client.right,
        client.bottom,
    ])
}

type Observation = (MapFrame, Option<[i32; 4]>, Option<MapUiFrame>);

fn sample(
    mut file: impl Write,
    mut read: impl FnMut() -> Result<Observation>,
    stop: &AtomicBool,
    seconds: Option<u64>,
    ui: bool,
) -> Result<(u64, u64)> {
    writeln!(
        file,
        "time,elapsed_ms,map_scale,read_us,cursor_x,cursor_y,client_width,client_height,{}",
        MapFrame::columns()
            .chain(MapUiFrame::COLUMNS.into_iter().filter(|_| ui))
            .collect::<Vec<_>>()
            .join(",")
    )?;
    let start = Instant::now();
    let mut previous = None;
    let mut samples = 0;
    let mut changes = 0;
    let mut tick = 0;
    while seconds.is_none_or(|limit| tick < limit) {
        std::thread::sleep(Duration::from_secs(tick).saturating_sub(start.elapsed()));
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let time = Local::now().to_rfc3339_opts(chrono::SecondsFormat::Millis, false);
        let before = Instant::now();
        let (frame, cursor, ui_frame) =
            read().with_context(|| format!("Read failed after {samples} samples at {time}"))?;
        ensure!(ui == ui_frame.is_some(), "Unexpected UI sample shape");
        let value = frame.scale;
        let us = before.elapsed().as_micros();
        let ms = before.duration_since(start).as_millis();
        write!(file, "{time},{ms},{value},{us}")?;
        if let Some([x, y, w, h]) = cursor {
            write!(file, ",{x},{y},{w},{h}")?;
        } else {
            write!(file, ",,,,")?;
        }
        for field in frame
            .values
            .iter()
            .chain(ui_frame.iter().flat_map(|frame| &frame.values))
        {
            write!(file, ",\"{}\"", field.to_string().replace('"', "\"\""))?;
        }
        writeln!(file)?;
        file.flush()?;
        println!("{time}  +{ms} ms  MapScale={value}  read={us} us");
        if previous.is_some_and(|last| last != value) {
            changes += 1;
        }
        previous = Some(value);
        samples += 1;
        // Skip missed slots instead of issuing several reads in a burst.
        tick = start.elapsed().as_secs() + 1;
    }
    Ok((samples, changes))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn samples_each_second_and_preserves_unchanged_values() {
        let mut csv = Vec::new();
        let mut values = [1.0, 1.0, 1.5].into_iter();
        let summary = sample(
            &mut csv,
            || {
                Ok((
                    MapFrame {
                        scale: values.next().unwrap(),
                        values: Default::default(),
                    },
                    None,
                    None,
                ))
            },
            &AtomicBool::new(false),
            Some(3),
            false,
        )
        .unwrap();
        assert_eq!(summary, (3, 1));
        let csv = String::from_utf8(csv).unwrap();
        let rows: Vec<_> = csv
            .lines()
            .skip(1)
            .map(|s| s.split(',').collect::<Vec<_>>())
            .collect();
        assert_eq!(
            rows.iter().map(|r| r[2]).collect::<Vec<_>>(),
            ["1", "1", "1.5"]
        );
        for (i, row) in rows.iter().enumerate() {
            assert!(row[1].parse::<usize>().unwrap() >= 1000 * i);
        }
    }
    #[test]
    fn writes_cursor_and_bounded_map_data_on_one_row() {
        let mut csv = Vec::new();
        sample(
            &mut csv,
            || {
                let mut frame = MapFrame {
                    scale: 2.0,
                    values: Default::default(),
                };
                frame.values[3] = serde_json::json!(8);
                frame.values[8] = serde_json::json!({"x":12,"y":-2});
                let ui = MapUiFrame {
                    values: [
                        serde_json::json!(true),
                        serde_json::json!({"pan":{"x":5,"y":7}}),
                        Default::default(),
                        Default::default(),
                        Default::default(),
                        serde_json::json!([]),
                    ],
                };
                Ok((frame, Some([960, 540, 1920, 1080]), Some(ui)))
            },
            &AtomicBool::new(false),
            Some(1),
            true,
        )
        .unwrap();
        let csv = String::from_utf8(csv).unwrap();
        assert!(csv.contains("cursor_x,cursor_y,client_width,client_height"));
        assert!(
            csv.lines()
                .next()
                .unwrap()
                .ends_with(&MapUiFrame::COLUMNS.join(","))
        );
        assert!(csv.contains(r#""{""pan"":{""x"":5,""y"":7}}""#));
        assert!(csv.contains(",960,540,1920,1080,"));
        assert!(csv.contains(r#""{""x"":12,""y"":-2}""#));
        assert_eq!(csv.lines().count(), 2);
    }
    #[test]
    fn does_not_emit_a_value_for_a_failed_read() {
        let mut csv = Vec::new();
        let error = sample(
            &mut csv,
            || bail!("unavailable"),
            &AtomicBool::new(false),
            Some(1),
            false,
        )
        .unwrap_err();
        let report = format!("{error:#}");
        assert!(report.contains("after 0 samples") && report.contains("unavailable"));
        assert_eq!(String::from_utf8(csv).unwrap().lines().count(), 1);
    }
}
