use crate::net;
use anyhow::{Context, Result, ensure};
use md5::Md5;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::{
    fs,
    io::Read,
    path::{Path, PathBuf},
};

pub(super) const SDK: &str = "Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland";
const INDEX: &str = "https://prod-cn-alicdn-gamestarter.kurogame.com/launcher/game/10003_oLNgHF1CESo51DGHN2odtp40e3oI1HfZ/G152/official/index.json";
#[derive(Clone, Deserialize, Serialize)]
pub(super) struct File {
    pub(super) dest: String,
    pub(super) size: u64,
    pub(super) md5: String,
}
pub(super) fn hash(path: &Path) -> Result<String> {
    let mut input = fs::File::open(path)?;
    let mut hash = Md5::new();
    let mut buffer = [0u8; 128 * 1024];
    loop {
        let n = input.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        hash.update(&buffer[..n]);
    }
    Ok(format!("{:x}", hash.finalize()))
}
pub(super) fn matches(path: &Path, file: &File) -> bool {
    fs::metadata(path).is_ok_and(|m| m.is_file() && m.len() == file.size)
        && hash(path).is_ok_and(|h| h.eq_ignore_ascii_case(&file.md5))
}
pub(super) fn installation(source: &Path, data: &Path) -> PathBuf {
    let key = format!(
        "{:X}",
        Sha256::digest(source.to_string_lossy().to_uppercase().as_bytes())
    );
    data.join("WeGame").join(&key[..16])
}

pub(super) fn official_files() -> Result<(reqwest::Url, Vec<File>)> {
    let index: Value = serde_json::from_slice(
        &net::bytes(INDEX, 8 * 1024 * 1024).context("fetch official index")?,
    )
    .context("parse official index")?;
    let cdn = reqwest::Url::parse(
        index["cdnList"][0]["url"]
            .as_str()
            .context("official CDN")?,
    )?;
    let pack = &index["resourcePacks"]["common"];
    let bytes = net::bytes(
        cdn.join(pack["indexFile"].as_str().context("official manifest")?)?
            .as_str(),
        32 * 1024 * 1024,
    )
    .context("fetch official resource manifest")?;
    ensure!(
        format!("{:x}", Md5::digest(&bytes))
            .eq_ignore_ascii_case(pack["indexFileMd5"].as_str().context("official checksum")?),
        "official manifest checksum mismatch"
    );
    let manifest: Value =
        serde_json::from_slice(&bytes).context("parse official resource manifest")?;
    let files: Vec<File> = serde_json::from_value(manifest["resource"].clone())
        .context("parse official resource entries")?;
    Ok((
        cdn.join(pack["baseUrl"].as_str().context("official base URL")?)?,
        files,
    ))
}
