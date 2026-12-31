//! Mainland channels share verified program files but keep separate login and save directories.
//! The wire commands keep their sdk_* names for compatibility with existing desktop hosts.
mod bilibili;
mod download;
mod legacy;
mod resources;
use crate::{launcher, net, retention, storage};
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::{Read, Seek, SeekFrom},
    os::windows::fs::MetadataExt,
    path::{Path, PathBuf},
    sync::{LazyLock, atomic::AtomicBool},
};
use wuwa_protocol::{ErrorCode, GameChannel, HostError, SdkPhase, SdkStatus};

pub(crate) const VERSION: &str = "4.0.0";
const EDGE: u64 = 24 * 1024;
const MANIFEST: &str = include_str!("capture_client/4.0.0.json");
static FILES: LazyLock<Vec<Entry>> =
    LazyLock::new(|| serde_json::from_str(MANIFEST).expect("bundled capture manifest"));
static COMMON: LazyLock<Vec<Entry>> = LazyLock::new(|| {
    FILES
        .iter()
        .filter(|entry| !entry.is_sdk())
        .cloned()
        .collect()
});
#[derive(Clone, Deserialize)]
struct Entry {
    dest: String,
    size: u64,
    sha256: String,
    middle: Option<String>,
    alias: Option<String>,
}

impl Entry {
    fn is_sdk(&self) -> bool {
        Path::new(&self.dest).starts_with(launcher::MAINLAND_SDK)
    }
}

enum Source {
    Shared(PathBuf),
    Copy(PathBuf),
    Edges(PathBuf),
    Download,
}
impl Source {
    fn cost(&self, file: &Entry) -> u64 {
        match self {
            Self::Copy(_) | Self::Shared(_) => 0,
            Self::Edges(_) => EDGE * 2,
            Self::Download => file.size,
        }
    }
}

fn hash(file: &Path, skip: u64) -> Result<String> {
    let mut f = fs::File::open(file)?;
    let len = f.metadata()?.len();
    ensure!(len >= 2 * skip, "invalid file size");
    f.seek(SeekFrom::Start(skip))?;
    let mut hash = ring::digest::Context::new(&ring::digest::SHA256);
    let mut input = f.take(len - skip * 2);
    let mut buf = [0; 128 * 1024];
    loop {
        let n = input.read(&mut buf)?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
    }
    Ok(hash
        .finish()
        .as_ref()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect())
}
fn matches_file(path: &Path, entry: &Entry) -> Result<bool> {
    Ok(
        fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == entry.size)
            && hash(path, 0)? == entry.sha256,
    )
}

fn source_for(file: &Entry, roots: &[PathBuf]) -> Result<Source> {
    let mut partial = None;
    for root in roots {
        for name in std::iter::once(&file.dest).chain(file.alias.iter()) {
            let path = root.join(name);
            if !fs::metadata(&path).is_ok_and(|m| m.is_file() && m.len() == file.size) {
                continue;
            }
            if hash(&path, 0)? == file.sha256 {
                return Ok(Source::Copy(path));
            }
            if partial.is_none()
                && let Some(middle) = &file.middle
                && hash(&path, EDGE)? == *middle
            {
                partial = Some(Source::Edges(path));
            }
        }
    }
    Ok(partial.unwrap_or(Source::Download))
}

fn folder(data: &Path) -> PathBuf {
    data.join("CaptureEnvironment")
}
#[derive(Clone, Copy)]
struct Environment<'a> {
    data: &'a Path,
    bilibili: bool,
}

impl<'a> Environment<'a> {
    fn for_game(data: &'a Path, game: &Path) -> Option<Self> {
        let bilibili = match launcher::channel(game) {
            GameChannel::Official | GameChannel::WeGame => false,
            GameChannel::Bilibili => true,
            GameChannel::Global | GameChannel::Unknown => return None,
        };
        Some(Self { data, bilibili })
    }
    fn files(self) -> &'static [Entry] {
        if self.bilibili { &COMMON } else { &FILES }
    }
    fn root(self) -> PathBuf {
        folder(self.data).join(if self.bilibili { "bilibili" } else { "game" })
    }
    fn marker(self) -> PathBuf {
        folder(self.data).join(if self.bilibili {
            "bilibili-ready.json"
        } else {
            "ready.json"
        })
    }
    fn sibling(self) -> Self {
        Self {
            bilibili: !self.bilibili,
            ..self
        }
    }
    fn sync(self, base: &Path, cancel: &AtomicBool) -> Result<()> {
        let root = self.root();
        if self.bilibili {
            bilibili::sync(base, &root, cancel)?;
        }
        resources::sync(
            base,
            &root,
            if self.bilibili { "10004" } else { "10003" },
            cancel,
        )
    }
}

fn source_root<'a>(data: &Path, game: &'a Path) -> Result<&'a Path> {
    let root = game
        .parent()
        .filter(|_| launcher::valid(game))
        .ok_or_else(|| HostError::new(ErrorCode::InvalidGamePath))?;
    ensure!(
        !folder(data).exists()
            || !fs::canonicalize(root)?.starts_with(fs::canonicalize(folder(data))?),
        HostError::new(ErrorCode::InvalidGamePath)
    );
    Ok(root)
}

pub fn applicable(data: &Path, game: &Path) -> bool {
    Environment::for_game(data, game).is_some()
}

// Avoid hashing the entire client on every launch. An explicit recheck verifies all contents.
fn stamp(root: &Path, files: &[Entry]) -> Option<String> {
    let mut h = Sha256::new();
    h.update(MANIFEST);
    for file in files {
        let meta = fs::metadata(root.join(&file.dest)).ok()?;
        if !meta.is_file() || meta.len() != file.size {
            return None;
        }
        h.update(meta.last_write_time().to_le_bytes());
    }
    Some(format!("{:x}", h.finalize()))
}
fn ready(env: Environment<'_>, files: &[Entry]) -> bool {
    storage::read(&env.marker()).is_ok_and(|v| {
        v["version"] == VERSION && stamp(&env.root(), files).is_some_and(|id| v["stamp"] == id)
    })
}
struct Plan<'a> {
    work: Vec<(&'a Entry, Source)>,
    total: u64,
    installed: u64,
    ready: bool,
}

fn inspect<'a>(
    env: Environment<'_>,
    base: &Path,
    files: &'a [Entry],
    verify: bool,
    cancel: &AtomicBool,
) -> Result<Plan<'a>> {
    let root = env.root();
    let current = ready(env, files);
    if current && !verify {
        return Ok(Plan {
            work: vec![],
            total: 0,
            installed: files.iter().map(|f| f.size).sum(),
            ready: true,
        });
    }
    let mut roots = vec![base.to_owned()];
    let sibling = env.sibling().root();
    if !env.bilibili {
        roots.extend(legacy::roots(env.data));
    }
    if launcher::is_wegame(&base.join("Wuthering Waves.exe"))
        && let Some(other) = launcher::detect("").map(PathBuf::from)
        && !launcher::is_wegame(&other)
        && let Some(p) = other.parent()
    {
        roots.push(p.to_owned());
    }
    let mut work = Vec::new();
    // Several SDK folders ship the same assets. Install the cheapest source first,
    // then use that verified file for every identical target.
    let mut reusable = std::collections::HashMap::new();
    let mut installed = 0;
    for file in files {
        net::check(cancel)?;
        let dest = net::relative(&root, &file.dest)?;
        if let Ok(info) = fs::metadata(&dest) {
            installed += info.len()
        }
        if matches_file(&dest, file)? {
            reusable.insert(&file.sha256, dest);
            continue;
        }
        let other = sibling.join(&file.dest);
        let source = if !file.is_sdk() && matches_file(&other, file)? {
            Source::Shared(other)
        } else {
            source_for(file, &roots)?
        };
        work.push((file, source));
    }
    work.sort_by_key(|(file, src)| src.cost(file));
    let mut total = 0;
    for (file, source) in &mut work {
        if let Some(path) = reusable.get(&file.sha256) {
            *source = Source::Copy(path.clone());
        } else {
            total += source.cost(file);
            reusable.insert(&file.sha256, root.join(&file.dest));
        }
    }
    Ok(Plan {
        ready: current && work.is_empty(),
        work,
        total,
        installed,
    })
}
fn installed(env: Environment<'_>) -> Result<bool> {
    let root = env.root();
    Ok(env.marker().exists()
        || root.join("Client/Content").is_dir()
        || (env.bilibili && root.join(launcher::MAINLAND_SDK).is_dir())
        || env.files().iter().any(|f| root.join(&f.dest).is_file())
        || (!env.bilibili && legacy::has_files(env.data)?))
}

pub fn has_files(data: &Path, game: &Path) -> Result<bool> {
    if let Some(env) = Environment::for_game(data, game) {
        return installed(env);
    }
    if !game.as_os_str().is_empty() {
        return Ok(false);
    }
    let env = Environment {
        data,
        bilibili: false,
    };
    Ok(installed(env)? || installed(env.sibling())?)
}

pub fn check(data: &Path, game: &Path, verify: bool) -> Result<SdkStatus> {
    if !launcher::valid(game) {
        return Ok(SdkStatus::progress(SdkPhase::Incompatible, 0, 0));
    }
    let Some(env) = Environment::for_game(data, game) else {
        return Ok(SdkStatus::progress(SdkPhase::NotApplicable, 0, 0));
    };
    let base = source_root(data, game)?;
    if env.bilibili && !bilibili::available(base) {
        return Ok(SdkStatus::progress(SdkPhase::Incompatible, 0, 0));
    }
    let plan = inspect(env, base, env.files(), verify, &AtomicBool::new(false))?;
    let previous = storage::read(&env.marker()).ok();
    let login_bytes = if env.bilibili {
        bilibili::installed_size(&env.root())?
    } else {
        0
    };
    let phase = if plan.ready && (!env.bilibili || bilibili::available(&env.root())) {
        SdkPhase::Ready
    } else if previous.is_some() {
        SdkPhase::Outdated
    } else {
        SdkPhase::Missing
    };
    Ok(SdkStatus {
        installed: Some(plan.installed + login_bytes > 0),
        installed_version: previous.and_then(|v| v["version"].as_str().map(str::to_owned)),
        installed_bytes: Some((plan.installed + login_bytes) as f64),
        available_version: Some(VERSION.into()),
        ..SdkStatus::progress(phase, 0, plan.total)
    })
}

fn install(
    env: Environment<'_>,
    files: &[Entry],
    plan: Plan<'_>,
    cancel: &AtomicBool,
    progress: &impl Fn(SdkStatus),
) -> Result<()> {
    let root = env.root();
    fs::create_dir_all(&root)?;
    let partial = folder(env.data).join("file.partial");
    if partial.exists() {
        fs::remove_file(&partial)?;
    }
    let client = net::client()?;
    let mut received = 0;
    let mut total = plan.total;
    let mut reported = std::time::Instant::now();
    for (file, source) in plan.work {
        net::check(cancel)?;
        let dest = net::relative(&root, &file.dest)?;
        fs::create_dir_all(dest.parent().context("client folder")?)?;
        let mut cost = source.cost(file);
        let result = download::stage(file, &source, &partial, &client, cancel, |n, actual| {
            total = total - cost + actual;
            cost = actual;
            if reported.elapsed().as_millis() >= 120 || n == actual {
                progress(SdkStatus::progress(
                    SdkPhase::Downloading,
                    received + n,
                    total,
                ));
                reported = std::time::Instant::now();
            }
        });
        if let Err(e) = result {
            let _ = fs::remove_file(&partial);
            return Err(e);
        }
        fs::rename(&partial, &dest)?;
        received += cost;
    }
    net::check(cancel)?;
    progress(SdkStatus::progress(SdkPhase::Preparing, received, total));
    let stamp = stamp(&root, files).context("incomplete capture client")?;
    storage::write(
        &env.marker(),
        &serde_json::json!({"version": VERSION,"stamp":stamp}),
    )
}
pub fn prepare(
    data: &Path,
    game: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(SdkStatus),
) -> Result<()> {
    wuwa_rust_probe::game::ensure_not_running()?;
    let base = source_root(data, game)?;
    let env = Environment::for_game(data, game)
        .ok_or_else(|| HostError::new(ErrorCode::InvalidGamePath))?;
    progress(SdkStatus::progress(SdkPhase::Preparing, 0, 0));
    let plan = inspect(env, base, env.files(), true, cancel)?;
    env.sync(base, cancel)?;
    install(env, env.files(), plan, cancel, &progress)
}

pub fn launch_path(data: &Path, game: &Path, cancel: &AtomicBool) -> Result<PathBuf> {
    let Some(env) = Environment::for_game(data, game) else {
        return Ok(game.to_owned());
    };
    let base = source_root(data, game)?;
    ensure!(
        ready(env, env.files()),
        "capture environment requires preparation"
    );
    env.sync(base, cancel)?;
    Ok(env.root().join("Wuthering Waves.exe"))
}

fn remove_files(env: Environment<'_>, files: &[Entry]) -> Result<()> {
    let root = env.root();
    for file in files {
        let dest = net::relative(&root, &file.dest)?;
        if dest.is_file() {
            fs::remove_file(dest)?;
        }
    }
    for p in [
        env.marker(),
        folder(env.data).join("file.partial"),
        root.join("Client/Content"),
        root.join("Client/Saved/Resources"),
        root.join("launcherDownloadConfig.json"),
        root.join("resource-source.json"),
        root.join("Client/Saved/LauncherBridge/PackageState.json"),
    ] {
        if fs::symlink_metadata(&p).is_ok() {
            retention::remove(&p)?;
        }
    }
    if env.bilibili {
        let sdk = root.join(launcher::MAINLAND_SDK);
        if sdk.exists() {
            retention::remove(&sdk)?;
        }
        Ok(())
    } else {
        legacy::delete_files(env.data)
    }
}
pub fn delete(data: &Path, game: &Path) -> Result<()> {
    wuwa_rust_probe::game::ensure_not_running()?;
    if let Some(env) = Environment::for_game(data, game) {
        return remove_files(env, env.files());
    }
    ensure!(
        game.as_os_str().is_empty(),
        HostError::new(ErrorCode::InvalidGamePath)
    );
    let env = Environment {
        data,
        bilibili: false,
    };
    remove_files(env, &FILES)?;
    remove_files(env.sibling(), &COMMON)
}

#[cfg(test)]
mod tests;
