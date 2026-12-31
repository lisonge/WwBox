use super::{
    frontend::Selection,
    native::{installer_command, launch_installer},
    package::{extract_package, verify_archive},
    *,
};
use crate::storage;
use serde_json::{Value, json};
use sha2::{Digest, Sha512};
use std::io::Read;
use std::{
    fs,
    path::{Path, PathBuf},
    sync::atomic::AtomicBool,
};
fn append(
    builder: &mut tar::Builder<flate2::write::GzEncoder<fs::File>>,
    name: &str,
    bytes: &[u8],
) {
    let mut header = tar::Header::new_gnu();
    header.set_size(bytes.len() as u64);
    header.set_mode(0o644);
    header.set_entry_type(tar::EntryType::Regular);
    header.as_mut_bytes()[..name.len()].copy_from_slice(name.as_bytes());
    header.set_cksum();
    builder.append(&header, bytes).unwrap();
}
fn archive(root: &Path, name: &str, body: &[u8], manifest: &Release) -> PathBuf {
    fs::create_dir_all(root).unwrap();
    let path = root.join("package.tgz");
    let encoder = flate2::write::GzEncoder::new(
        fs::File::create(&path).unwrap(),
        flate2::Compression::default(),
    );
    let mut builder = tar::Builder::new(encoder);
    append(&mut builder, "package/package.json", b"{}");
    append(
        &mut builder,
        "package/dist/manifest.json",
        &serde_json::to_vec(manifest).unwrap(),
    );
    append(&mut builder, &format!("package/dist/{name}"), body);
    builder.into_inner().unwrap().finish().unwrap();
    path
}
fn package(root: &Path, name: &str, version: &str) -> (PathBuf, Release) {
    let body = b"test frontend";
    let release = Release {
        schema_version: 2,
        version: version.into(),
        notes: empty_notes(),
        history: BTreeMap::new(),
        installer: None,
        protocol_major: PROTOCOL,
        required_capabilities: BTreeMap::new(),
    };
    let path = archive(root, name, body, &release);
    (path, release)
}
#[test]
fn registry_language_and_package_identity() {
    assert_eq!(registry("zh-CN"), "https://registry.npmmirror.com");
    for language in ["zh-TW", "en", "ja", "ko", "de", "es", "fr", "pt", "th"] {
        assert_eq!(registry(language), "https://registry.npmjs.org");
    }
    let release = Release {
        schema_version: 2,
        version: "1.10.0".into(),
        history: BTreeMap::new(),
        notes: wuwa_protocol::UpdateNotes::Localized(BTreeMap::from([(
            "en".into(),
            "Release notes".into(),
        )])),
        installer: Some("nsis".into()),
        protocol_major: 0,
        required_capabilities: BTreeMap::new(),
    };
    let metadata = json!({"name":"wwbox-setup","version":"1.10.0","updateManifest":release.clone(),"dist":{"tarball":"https://registry.npmmirror.com/wwbox-setup/-/wwbox-setup-1.10.0.tgz","integrity":format!("sha512-{}", STANDARD.encode([0;64]))}});
    let parse = |value: &Value, current: &str| {
        metadata_offer(&serde_json::to_vec(value).unwrap(), "wwbox-setup", current)
    };
    let offer = parse(&metadata, "1.2.0").unwrap().offer.unwrap();
    assert!(offer.tarball.starts_with("https://registry.npmmirror.com/"));
    assert!(matches!(
        offer.validate().unwrap().notes,
        wuwa_protocol::UpdateNotes::Localized(_)
    ));
    assert!(parse(&metadata, "1.10.0").unwrap().offer.is_none());
    let older = parse(&metadata, "2.0.0").unwrap();
    assert!(older.offer.is_none());
    assert_eq!(older.latest_version, "1.10.0");
    for (field, value) in [("name", json!("wwbox-ui")), ("version", json!("1.11.0"))] {
        let mut changed = metadata.clone();
        changed[field] = value;
        assert!(parse(&changed, "1.0.0").is_err());
    }
    let mut changed = metadata.clone();
    changed["dist"]["tarball"] = json!("http://example.org/setup.tgz");
    assert!(parse(&changed, "1.0.0").is_err());
    changed = metadata.clone();
    changed["updateManifest"]["version"] = json!("invalid");
    assert!(parse(&changed, "1.0.0").is_err());
}
#[test]
fn package_integrity_and_extraction() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let (path, manifest) = package(&root, "index.html", "1.0.0");
    let digest = format!(
        "sha512-{}",
        STANDARD.encode(Sha512::digest(fs::read(&path).unwrap()))
    );
    verify_archive(&path, &digest).unwrap();
    extract_package(&path, &root.join("out"), &manifest, &AtomicBool::new(false)).unwrap();
    assert_eq!(
        fs::read(root.join("out/index.html")).unwrap(),
        b"test frontend"
    );
    assert!(extract_package(&path, &root.join("out"), &manifest, &AtomicBool::new(true)).is_err());
    fs::write(&path, b"modified archive").unwrap();
    assert!(verify_archive(&path, &digest).is_err());
    fs::remove_dir_all(root).unwrap();
}
#[test]
#[ignore = "run after scripts/desktop/package-release.test.ts creates pnpm packages"]
fn real_pnpm_packages_install() {
    let root = Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .join("artifacts/npm-update-test/artifacts/release");
    for (kind, name) in [("frontend", "wwbox-ui"), ("native", "wwbox-setup")] {
        let path = root.join(kind).join(format!("{name}-1.2.3.tgz"));
        let mut tar =
            tar::Archive::new(flate2::read::GzDecoder::new(fs::File::open(&path).unwrap()));
        let mut manifest = None;
        for entry in tar.entries().unwrap() {
            let mut entry = entry.unwrap();
            if entry.path().unwrap() == Path::new("package/dist/manifest.json") {
                let mut bytes = Vec::new();
                entry.read_to_end(&mut bytes).unwrap();
                manifest = Some(serde_json::from_slice::<Release>(&bytes).unwrap());
            }
        }
        let manifest = manifest.unwrap();
        let destination = root.join(kind).join("extracted");
        extract_package(&path, &destination, &manifest, &AtomicBool::new(false)).unwrap();
        if kind == "native" {
            let update = manifest
                .update_offer(&Version::parse("1.1.10").unwrap())
                .unwrap();
            assert_eq!(update.history.len(), 1);
            assert_eq!(update.history[0].version, "1.2.2");
            assert_eq!(
                fs::read(destination.join("setup.exe")).unwrap(),
                b"Test installer"
            );
        } else {
            let service = Frontend::load(&root.join("client"), true).unwrap();
            service.install(&path, &manifest).unwrap();
            service.apply().unwrap();
            assert_eq!(
                service.asset("/index.html").unwrap().0,
                b"<html>Test UI</html>"
            );
        }
    }
}
#[test]
fn frontend_install_ready_restart_and_failed_candidate() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let service = Frontend::load(&root, true).unwrap();
    let bundled = service.version();
    let (path, release) = package(&root, "index.html", "1.0.0");
    service.install(&path, &release).unwrap();
    assert_eq!(service.version(), bundled);
    service.apply().unwrap();
    assert!(service.needs_confirmation());
    service.ready("1.0.0").unwrap();
    assert!(!service.needs_confirmation());
    let next = Frontend::load(&root, true).unwrap();
    assert_eq!(next.version(), "1.0.0");
    let (path, release) = package(&root, "index.html", "1.1.0");
    next.install(&path, &release).unwrap();
    next.apply().unwrap();
    // Restart before ready rolls back to the last confirmed UI.
    let recovered = Frontend::load(&root, true).unwrap();
    assert_eq!(recovered.version(), "1.0.0");
    assert!(recovered.asset("/index.html").is_some());
    let (path, release) = package(&root, "../escape.js", "1.2.0");
    assert!(recovered.install(&path, &release).is_err());
    fs::remove_dir_all(root).unwrap();
}
#[test]
fn startup_selects_newest_compatible_ui_and_prefers_bundled_on_ties() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let initial = Frontend::load_with_bundled(&root, true, "0.1.1000").unwrap();
    for version in ["0.1.1500", "0.1.2000", "0.1.3000"] {
        let (path, release) = package(&root, "index.html", version);
        initial.install(&path, &release).unwrap();
    }
    let selection = Selection {
        active: Some("0.1.2000".into()),
        previous: Some("0.1.1500".into()),
        pending: Some("0.1.3000".into()),
        trying: None,
    };
    for (bundled, expected, downloaded) in [
        ("0.1.1000", "0.1.3000", true),
        ("0.1.3000", "0.1.3000", false),
        ("0.1.4000", "0.1.4000", false),
    ] {
        initial.save(&selection).unwrap();
        let next = Frontend::load_with_bundled(&root, true, bundled).unwrap();
        assert_eq!(next.version(), expected);
        assert_eq!(next.uses_downloaded(), downloaded);
    }
    let manifest_path = initial.directory("0.1.3000").unwrap().join("manifest.json");
    let mut manifest = storage::read(&manifest_path).unwrap();
    manifest["protocolMajor"] = json!(PROTOCOL + 1);
    storage::write(&manifest_path, &manifest).unwrap();
    initial.save(&selection).unwrap();
    let next = Frontend::load_with_bundled(&root, true, "0.1.1000").unwrap();
    assert_eq!(next.version(), "0.1.2000");
    initial.save(&selection).unwrap();
    let next = Frontend::load_with_bundled(&root, true, "0.1.2500").unwrap();
    assert_eq!(next.version(), "0.1.2500");
    assert!(!next.uses_downloaded());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn failed_pending_ui_falls_back_to_newer_bundled_ui() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let service = Frontend::load_with_bundled(&root, true, "0.1.1000").unwrap();
    let (path, release) = package(&root, "index.html", "0.1.2000");
    service.install(&path, &release).unwrap();
    service.apply().unwrap();
    service.ready("0.1.2000").unwrap();
    let (path, release) = package(&root, "index.html", "0.1.4000");
    service.install(&path, &release).unwrap();
    service.apply().unwrap();
    let next = Frontend::load_with_bundled(&root, true, "0.1.3000").unwrap();
    assert_eq!(next.version(), "0.1.3000");
    assert!(!next.uses_downloaded());
    assert!(!next.needs_confirmation());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn downloaded_frontend_resolves_assets_and_spa_routes() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let service = Frontend::load(&root, true).unwrap();
    assert!(service.asset("/settings").is_none());
    let (path, release) = package(&root, "index.html", "1.0.0");
    service.install(&path, &release).unwrap();
    service.apply().unwrap();
    let directory = service.directory("1.0.0").unwrap();
    fs::create_dir_all(directory.join("assets")).unwrap();
    fs::write(directory.join("assets/app.js"), b"updated script").unwrap();
    fs::write(directory.join("help.html"), b"help page").unwrap();
    fs::create_dir_all(directory.join("nested")).unwrap();
    fs::write(directory.join("nested/index.html"), b"nested page").unwrap();

    for route in [
        "/",
        "/index.html",
        "/settings",
        "/achievement",
        "/achievement/s/1.EAAAA",
        "/map/s/1.BAgF",
        "/achievement/export/",
        "/unknown/page",
    ] {
        let (data, mime) = service.asset(route).unwrap();
        assert_eq!(data, b"test frontend", "{route}");
        assert_eq!(mime, "text/html", "{route}");
    }
    assert_eq!(
        service.asset("/assets/app.js").unwrap().0,
        b"updated script"
    );
    assert_eq!(service.asset("/help.html").unwrap().0, b"help page");
    assert_eq!(
        service.asset("/nested/index.html").unwrap().0,
        b"nested page"
    );
    assert_eq!(service.asset("/help").unwrap().0, b"test frontend");
    assert_eq!(service.asset("/nested/").unwrap().0, b"test frontend");
    assert!(service.asset("/../outside").is_none());

    fs::remove_file(directory.join("index.html")).unwrap();
    // No downloaded response leaves the bundled Tauri response intact.
    assert!(service.asset("/settings").is_none());
    assert!(service.asset("/index.html").is_none());
    fs::remove_dir_all(root).unwrap();
}
#[test]
fn native_setup_uses_nsis_upgrade_arguments() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let (_, mut release) = package(&root, "setup.exe", "1.0.0");
    let source = root.join("setup.exe");
    fs::write(&source, b"test frontend").unwrap();
    release.installer = Some("nsis".into());
    let offer = release.clone();
    let command = installer_command(&offer, &source, Path::new(r"C:\Test App\呜呜工具箱")).unwrap();
    assert_eq!(command.get_program(), source.as_os_str());
    let arguments: Vec<_> = command.get_args().collect();
    assert_eq!(
        arguments,
        ["/P", "/UPDATE", "/R", r"/D=C:\Test App\呜呜工具箱"]
    );
    // An invalid executable cannot launch; the caller must keep the app open on this error.
    assert!(
        installer_command(&offer, &source, &root)
            .unwrap()
            .spawn()
            .is_err()
    );
    fs::remove_file(&source).unwrap();
    assert!(installer_command(&offer, &source, &root).is_err());
    release.installer = None;
    assert!(installer_command(&release, &source, &root).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(debug_assertions)]
fn debug_cannot_launch_native_installer() {
    let release: Release = serde_json::from_value(json!({
        "schemaVersion": 2, "version": "9.0.0", "installer": "nsis", "notes": {}
    }))
    .unwrap();
    let error = launch_installer(&release, Path::new("missing-setup.exe")).unwrap_err();
    assert!(matches!(
        error
            .downcast_ref::<wuwa_protocol::HostError>()
            .unwrap()
            .code,
        wuwa_protocol::ErrorCode::NativeInstallDisabled
    ));
}

#[test]
#[cfg(debug_assertions)]
fn debug_ignores_downloaded_frontend() {
    let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    let service = Frontend::load(&root, true).unwrap();
    let (path, release) = package(&root, "index.html", "9.0.0");
    service.install(&path, &release).unwrap();
    let local = Frontend::new(&root).unwrap();
    assert!(!local.uses_downloaded());
    assert_ne!(local.version(), "9.0.0");
    fs::remove_dir_all(root).unwrap();
}

#[test]
#[cfg(debug_assertions)]
fn debug_disables_both_update_checks() {
    for package in ["wwbox-ui", "wwbox-setup"] {
        let error = check(package, "0.1.0", "en").err().unwrap();
        assert!(matches!(
            check_error(&error),
            wuwa_protocol::UpdateCheck::UpdateNotConfigured
        ));
    }
}

#[test]
fn update_checks_do_not_require_a_key() {
    let error = check("unknown", "0.1.0", "en").err().unwrap().to_string();
    assert_eq!(error, "unknown update package");
}
