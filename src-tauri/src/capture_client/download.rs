use super::{EDGE, Entry, Source, matches_file};
use crate::net;
use anyhow::{Context, Result, ensure};
use reqwest::{
    StatusCode,
    blocking::Client,
    header::{ACCEPT_ENCODING, CONTENT_RANGE, RANGE},
};
use std::{
    fs::{self, File},
    io::{Read, Seek, SeekFrom, Write},
    path::Path,
    sync::atomic::AtomicBool,
};

// Official mainland 4.0.0 base. Only packaged paths from the pinned manifest are requested.
const ORIGIN: &str = "launcher/game/G152/10003/4.0.0/a66fee60ed794ee2af93b1e7df7c7d94/zip/";
const CDNS: [&str; 3] = [
    "https://pcdownload-aliyun.aki-game.com/",
    "https://pcdownload-qcloud.aki-game.com/",
    "https://pcdownload-huoshan.aki-game.com/",
];

fn transfer(
    client: &Client,
    url: &str,
    output: &mut File,
    size: u64,
    start: u64,
    length: u64,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64),
) -> Result<()> {
    net::check(cancel)?;
    let mut request = client.get(url).header(ACCEPT_ENCODING, "identity");
    let end = start + length - 1;
    if length != size {
        request = request.header(RANGE, format!("bytes={start}-{end}"));
    }
    let mut response = request.send()?.error_for_status()?;
    if length != size {
        let expected = format!("bytes {start}-{end}/{size}");
        ensure!(
            response.status() == StatusCode::PARTIAL_CONTENT
                && response
                    .headers()
                    .get(CONTENT_RANGE)
                    .and_then(|v| v.to_str().ok())
                    == Some(&expected),
            "unexpected content range"
        );
    }
    output.seek(SeekFrom::Start(start))?;
    let mut buf = [0; 128 * 1024];
    let mut received = 0;
    loop {
        net::check(cancel)?;
        let n = response.read(&mut buf)?;
        if n == 0 {
            break;
        }
        received += n as u64;
        ensure!(received <= length, "file exceeds expected size");
        output.write_all(&buf[..n])?;
        progress(received);
    }
    ensure!(received == length, "incomplete file");
    Ok(())
}

pub(super) fn stage(
    entry: &Entry,
    source: &Source,
    partial: &Path,
    client: &Client,
    cancel: &AtomicBool,
    mut progress: impl FnMut(u64, u64),
) -> Result<()> {
    if let Source::Shared(src) = source {
        if fs::hard_link(src, partial).is_err() {
            fs::copy(src, partial)?;
        }
        ensure!(
            matches_file(partial, entry)?,
            "shared file changed: {}",
            entry.dest
        );
        return Ok(());
    }
    let mut last = None;
    let mut edges = false;
    if let Source::Copy(src) | Source::Edges(src) = source {
        fs::copy(src, partial)?;
        if matches!(source, Source::Copy(_)) {
            ensure!(
                matches_file(partial, entry)?,
                "local copy changed: {}",
                entry.dest
            );
            return Ok(());
        }
        edges = true;
    }
    for ranged in [true, false] {
        if ranged && !edges {
            continue;
        }
        let cost = if ranged { EDGE * 2 } else { entry.size };
        for base in CDNS {
            net::check(cancel)?;
            let url = format!("{base}{ORIGIN}{}", entry.dest);
            let attempt = (|| -> Result<()> {
                let mut file = File::options()
                    .create(true)
                    .write(true)
                    .truncate(!ranged)
                    .open(partial)?;
                if ranged {
                    transfer(client, &url, &mut file, entry.size, 0, EDGE, cancel, |n| {
                        progress(n, cost)
                    })?;
                    transfer(
                        client,
                        &url,
                        &mut file,
                        entry.size,
                        entry.size - EDGE,
                        EDGE,
                        cancel,
                        |n| progress(EDGE + n, cost),
                    )?;
                } else {
                    transfer(
                        client,
                        &url,
                        &mut file,
                        entry.size,
                        0,
                        entry.size,
                        cancel,
                        |n| progress(n, cost),
                    )?;
                }
                drop(file);
                ensure!(
                    matches_file(partial, entry)?,
                    "capture file checksum mismatch"
                );
                Ok(())
            })();
            match attempt {
                Ok(()) => return Ok(()),
                Err(e) => last = Some(e),
            }
        }
    }
    Err(last.unwrap()).with_context(|| format!("prepare {}", entry.dest))
}
