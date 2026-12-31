use super::{Offer, Release, UpdateError};
use crate::{net, storage};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use sha2::{Digest, Sha512};
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};

pub(super) fn verify_archive(path: &Path, integrity: &str) -> Result<()> {
    let mut file = fs::File::open(path)?;
    let mut hash = Sha512::new();
    std::io::copy(&mut file, &mut hash)?;
    ensure!(
        format!("sha512-{}", STANDARD.encode(hash.finalize())) == integrity,
        UpdateError::IntegrityFailed
    );
    Ok(())
}
pub fn download(
    dir: &Path,
    offer: &Offer,
    cancel: &AtomicBool,
    progress: impl Fn(u64, Option<u64>),
) -> Result<PathBuf> {
    let release = offer.validate()?;
    let cache = if offer.package_name == "wwbox-setup" {
        "native"
    } else {
        "frontend"
    };
    let folder = dir
        .join("updates")
        .join(format!("{cache}-{}", release.version));
    fs::create_dir_all(&folder)?;
    let destination = folder.join("package.tgz");
    if !destination.exists() || verify_archive(&destination, &offer.integrity).is_err() {
        let partial = folder.join("download.part");
        let result = net::download_package(&offer.tarball, &partial, cancel, &progress)
            .and_then(|_| verify_archive(&partial, &offer.integrity));
        if let Err(error) = result {
            let _ = fs::remove_file(partial);
            return Err(error);
        }
        if destination.exists() {
            fs::remove_file(&destination)?;
        }
        fs::rename(partial, &destination)?;
    } else {
        let size = fs::metadata(&destination)?.len();
        progress(size, Some(size));
    }
    net::check(cancel)?;
    if offer.package_name == "wwbox-setup" {
        extract_package(&destination, &folder, &offer.manifest, cancel)?;
        ensure!(folder.join("setup.exe").is_file(), "missing installer");
        Ok(folder.join("setup.exe"))
    } else {
        Ok(destination)
    }
}
pub(super) fn extract_package(
    archive: &Path,
    destination: &Path,
    manifest: &Release,
    cancel: &AtomicBool,
) -> Result<()> {
    let decoder = flate2::read::GzDecoder::new(fs::File::open(archive)?);
    let mut archive = tar::Archive::new(decoder);
    for entry in archive.entries()? {
        net::check(cancel)?;
        let mut entry = entry?;
        ensure!(
            entry.header().entry_type().is_file(),
            "unexpected package entry"
        );
        let path = entry
            .path()?
            .to_str()
            .context("invalid package path")?
            .to_owned();
        if path == "package/package.json"
            || path == "package/README.md"
            || path == "package/LICENSE"
        {
            ensure!(
                entry.size() <= 4 * 1024 * 1024,
                "package metadata too large"
            );
            continue;
        }
        let name = path
            .strip_prefix("package/dist/")
            .context("unexpected package path")?;
        if name == "manifest.json" {
            continue;
        }
        let target = net::relative(destination, name)?;
        fs::create_dir_all(target.parent().unwrap())?;
        std::io::copy(&mut entry, &mut fs::File::create(&target)?)?;
    }
    storage::write(
        &destination.join("manifest.json"),
        &serde_json::to_value(manifest)?,
    )?;
    Ok(())
}
