use super::*;
fn official(data: &Path) -> Environment<'_> {
    Environment {
        data,
        bilibili: false,
    }
}
fn temp() -> PathBuf {
    let p = std::env::temp_dir().join(format!("wwbox-environment-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&p).unwrap();
    p
}
fn write(root: &Path, name: &str, data: &[u8]) {
    let p = root.join(name);
    fs::create_dir_all(p.parent().unwrap()).unwrap();
    fs::write(p, data).unwrap();
}
fn entry(name: &str, bytes: &[u8]) -> Entry {
    Entry {
        dest: name.into(),
        size: bytes.len() as u64,
        sha256: format!("{:x}", Sha256::digest(bytes)),
        alias: None,
        middle: None,
    }
}

fn client(root: &Path) -> PathBuf {
    write(root, "Wuthering Waves.exe", b"bootstrap");
    write(
        root,
        "Client/Binaries/Win64/Client-Win64-Shipping.exe",
        b"shipping",
    );
    root.join("Wuthering Waves.exe")
}

#[test]
fn bilibili_reuses_verified_program_but_has_private_login() {
    let data = temp();
    let base = data.join("installed");
    let game = client(&base);
    let cn = official(&data);
    let flag = AtomicBool::new(false);
    write(&base, "launcherDownloadConfig.json", br#"{"appId":10004}"#);
    assert_eq!(
        launcher::quality(&game).unwrap().channel,
        GameChannel::Bilibili
    );
    assert_eq!(
        check(&data, &game, false).unwrap().status,
        SdkPhase::Incompatible
    );
    let sdk = base.join(launcher::MAINLAND_SDK);
    write(&sdk, "KRSDK.dll", b"bili");
    write(&sdk, "KRSDKRes/Bilibili/icon.png", b"icon");
    write(&sdk, "KRSDKRes/KRSDKConfig.json", b"{}");
    fs::remove_file(base.join("launcherDownloadConfig.json")).unwrap();
    assert_eq!(launcher::channel(&game), GameChannel::Bilibili);
    let b = Environment::for_game(&data, &game).unwrap();
    assert!(applicable(&data, &game));
    assert!(!b.files().is_empty());
    assert!(b.files().iter().all(|file| !file.is_sdk()));
    let files = [entry("Wuthering Waves.exe", b"bootstrap")];
    let plan = inspect(cn, &base, &files, false, &flag).unwrap();
    install(cn, &files, plan, &flag, &|_| {}).unwrap();
    write(&cn.root(), "Client/Saved/Config/login", b"official");
    let plan = inspect(b, &base, &files, false, &flag).unwrap();
    assert!(matches!(plan.work[0].1, Source::Shared(_)));
    assert_eq!(plan.total, 0);
    b.sync(&base, &flag).unwrap();
    install(b, &files, plan, &flag, &|_| {}).unwrap();
    assert_eq!(
        storage::read(&b.root().join("launcherDownloadConfig.json")).unwrap()["appId"],
        "10004"
    );
    let dll = b.root().join(launcher::MAINLAND_SDK).join("KRSDK.dll");
    assert_eq!(fs::read(&dll).unwrap(), b"bili");
    write(&sdk, "KRSDK.dll", b"new login");
    assert_eq!(fs::read(&dll).unwrap(), b"bili");
    b.sync(&base, &flag).unwrap();
    assert_eq!(fs::read(&dll).unwrap(), b"new login");
    write(&b.root(), "Client/Saved/Config/login", b"bilibili");
    remove_files(b, &files).unwrap();
    assert!(!dll.exists());
    assert!(sdk.join("KRSDK.dll").exists());
    assert!(ready(cn, &files));
    assert!(!has_files(&data, &game).unwrap());
    assert!(has_files(&data, Path::new("")).unwrap());
    assert_eq!(
        fs::read(cn.root().join("Client/Saved/Config/login")).unwrap(),
        b"official"
    );
    assert_eq!(
        fs::read(b.root().join("Client/Saved/Config/login")).unwrap(),
        b"bilibili"
    );
    retention::remove(&data).unwrap();
}

#[test]
fn global_and_store_installs_launch_directly() {
    let data = temp();
    for path in [
        "international",
        "steamapps/common/Wuthering Waves",
        "Epic Games/WutheringWaves",
        "global-sdk",
        "epic-custom",
        "epic-nested/Wuthering Waves Game",
        "steam-custom",
    ] {
        let base = data.join(path);
        let game = client(&base);
        match path {
            "international" => write(
                &base,
                "launcherDownloadConfig.json",
                br#"{"appId":"50004"}"#,
            ),
            "global-sdk" => write(
                &base,
                "Client/Binaries/Win64/ThirdParty/KrPcSdk_Global/KRSDK.dll",
                b"sdk",
            ),
            "epic-custom" => write(&base, ".egstore/info", b"epic"),
            "epic-nested/Wuthering Waves Game" => {
                write(base.parent().unwrap(), ".egstore/info", b"epic")
            }
            "steam-custom" => {
                write(&base, "Client/Binaries/Win64/steam_api64.dll", b"steam");
                fs::create_dir_all(base.join(launcher::MAINLAND_SDK)).unwrap();
            }
            _ => {}
        }
        assert_eq!(
            launcher::quality(&game).unwrap().channel,
            GameChannel::Global
        );
        assert!(!applicable(&data, &game));
        assert_eq!(
            check(&data, &game, false).unwrap().status,
            SdkPhase::NotApplicable
        );
        assert_eq!(
            launch_path(&data, &game, &AtomicBool::new(false)).unwrap(),
            game
        );
        assert!(!folder(&data).exists());
    }
    write(&official(&data).root(), "Wuthering Waves.exe", b"cn");
    assert!(!has_files(&data, &data.join("international/Wuthering Waves.exe")).unwrap());
    retention::remove(&data).unwrap();
}

#[test]
fn manifest_only_contains_independent_files() {
    let mut paths = std::collections::HashSet::new();
    for f in FILES.iter() {
        assert!(paths.insert(f.dest.to_lowercase()));
        assert!(net::relative(Path::new("client"), &f.dest).is_ok());
        assert!(!f.dest.starts_with("Client/Saved/"));
        assert!(
            !f.dest.starts_with("Client/Content/") || f.dest.starts_with("Client/Content/Aki/")
        );
        assert_eq!(f.sha256.len(), 64);
        if f.middle.is_some() {
            assert!(f.size > EDGE * 2)
        }
    }
    assert!(paths.contains("wuthering waves.exe"));
    assert!(paths.contains("client/binaries/win64/client-win64-shipping.exe"));
}

#[test]
fn staged_download_installs_and_detects_changed_resources() {
    let dir = temp();
    let source = dir.join("installed");
    let sdk = format!("{}/sdk.dll", legacy::SDK);
    write(&dir, &format!("AuxiliarySdk/staging/{sdk}"), b"sdk");
    write(&source, "shared", b"abc");
    let mut alias = entry("copy", b"abc");
    alias.alias = Some("shared".into());
    let files = [entry(&sdk, b"sdk"), alias];
    let flag = AtomicBool::new(false);
    let plan = inspect(official(&dir), &source, &files, false, &flag).unwrap();
    assert_eq!(plan.total, 0);
    install(official(&dir), &files, plan, &flag, &|_| {}).unwrap();
    assert!(ready(official(&dir), &files));
    assert_eq!(
        fs::read(official(&dir).root().join("copy")).unwrap(),
        b"abc"
    );
    fs::write(official(&dir).root().join(&sdk), b"bad").unwrap();
    fs::remove_file(dir.join("AuxiliarySdk/staging").join(&sdk)).unwrap();
    let update = inspect(official(&dir), &source, &files, true, &flag).unwrap();
    assert!(!update.ready);
    assert_eq!(update.total, 3);
    assert!(
        inspect(
            official(&dir),
            &source,
            &files,
            true,
            &AtomicBool::new(true)
        )
        .is_err()
    );
    retention::remove(&dir).unwrap();
}
#[test]
fn identical_components_are_only_downloaded_once() {
    let dir = temp();
    let files = [entry("first", b"asset"), entry("second", b"asset")];
    let flag = AtomicBool::new(false);
    assert_eq!(
        inspect(official(&dir), &dir, &files, false, &flag)
            .unwrap()
            .total,
        5
    );
    write(&dir, "second", b"asset");
    let plan = inspect(official(&dir), &dir, &files, false, &flag).unwrap();
    assert_eq!(plan.total, 0);
    install(official(&dir), &files, plan, &flag, &|_| {}).unwrap();
    assert_eq!(
        fs::read(official(&dir).root().join("first")).unwrap(),
        b"asset"
    );
    retention::remove(&dir).unwrap();
}

#[test]
fn range_reuse_requires_a_matching_middle() {
    let dir = temp();
    let n = EDGE as usize;
    let mut data = vec![7; n * 3];
    let mut file = entry("sample", &data);
    file.middle = Some(format!("{:x}", Sha256::digest(&data[n..2 * n])));
    data[42] = 0;
    write(&dir, "sample", &data);
    assert_eq!(
        source_for(&file, std::slice::from_ref(&dir))
            .unwrap()
            .cost(&file),
        2 * EDGE
    );
    data[n + 1] = 0;
    write(&dir, "sample", &data);
    assert_eq!(
        source_for(&file, std::slice::from_ref(&dir))
            .unwrap()
            .cost(&file),
        3 * EDGE
    );
    retention::remove(&dir).unwrap();
}
#[test]
fn both_channels_preserve_login_and_share_only_resources() {
    let data = temp();
    let root = official(&data).root();
    let f = [entry("Wuthering Waves.exe", b"bootstrap")];
    let flag = AtomicBool::new(false);
    for channel in ["official", "wegame"] {
        let source = data.join(channel);
        write(&source, "Wuthering Waves.exe", b"bootstrap");
        write(
            &source,
            "Client/Binaries/Win64/Client-Win64-Shipping.exe",
            b"shipping",
        );
        write(&source, "Client/Content/Paks/base.pak", channel.as_bytes());
        write(&source, "Client/Saved/Resources/4.0.0/Base/a.pak", b"pak");
        write(&source, "Client/Saved/Resources/4.0.0/Base/a.sig", b"sig");
        write(
            &source,
            "Client/Saved/Resources/4.0.0/Mount/a.txt",
            b"mount",
        );
        write(
            &source,
            "Client/Saved/Resources/4.0.0/Partial/a.pak",
            b"incomplete",
        );
        write(&source, "Client/Saved/Config/settings.ini", b"original");
        if channel == "wegame" {
            write(
                &source,
                "rail_files/rail_game_identify.json",
                br#"{"game_id":2002137}"#,
            );
        } else {
            write(
                &source,
                "launcherDownloadConfig.json",
                br#"{"appId":"10003"}"#,
            );
        }
        let game = source.join("Wuthering Waves.exe");
        assert!(applicable(&data, &game));
        assert_eq!(launcher::is_wegame(&game), channel == "wegame");
        let plan = inspect(official(&data), &source, &f, false, &flag).unwrap();
        assert_eq!(plan.total, 0);
        install(official(&data), &f, plan, &flag, &|_| {}).unwrap();
        official(&data).sync(&source, &flag).unwrap();
        assert_eq!(
            fs::read(root.join("Client/Content/Paks/base.pak")).unwrap(),
            channel.as_bytes()
        );
        assert_eq!(
            fs::read(root.join("Client/Saved/Resources/4.0.0/Base/a.pak")).unwrap(),
            b"pak"
        );
        official(&data).sync(&source, &flag).unwrap();
        let resources = root.join("Client/Saved/Resources/4.0.0");
        assert!(junction::exists(resources.join("Base")).unwrap());
        assert!(!resources.join("Partial/a.pak").exists());
        fs::write(resources.join("Mount/a.txt"), b"private").unwrap();
        assert_eq!(
            fs::read(source.join("Client/Saved/Resources/4.0.0/Mount/a.txt")).unwrap(),
            b"mount"
        );
        write(&root, "Client/Saved/Config/settings.ini", b"login");
        write(&source, "Wuthering Waves.exe", b"changed");
        assert!(
            inspect(official(&data), &source, &f, false, &flag)
                .unwrap()
                .ready
        );
        assert_eq!(
            fs::read(root.join("Wuthering Waves.exe")).unwrap(),
            b"bootstrap"
        );
        assert_eq!(
            fs::read(source.join("Client/Saved/Config/settings.ini")).unwrap(),
            b"original"
        );
    }
    remove_files(official(&data), &f).unwrap();
    assert_eq!(
        fs::read(root.join("Client/Saved/Config/settings.ini")).unwrap(),
        b"login"
    );
    assert!(data.join("wegame/Client/Content/Paks/base.pak").exists());
    assert!(
        data.join("official/Client/Saved/Resources/4.0.0/Base/a.pak")
            .exists()
    );
    retention::remove(&data).unwrap();
}
#[test]
#[ignore = "requires a local 4.0.3 client and the official CDN"]
fn official_range_and_full_download() {
    let base = PathBuf::from(std::env::var_os("WWBOX_GAME_ROOT").unwrap());
    let data = temp();
    let flag = AtomicBool::new(false);
    let client = net::client().unwrap();
    for (name, expected) in [
        ("ClearThirdParty.exe", 2 * EDGE),
        ("Client/Content/Aki/Cursor/CursorData", 16),
    ] {
        let entry = FILES.iter().find(|f| f.dest == name).unwrap();
        let source = source_for(entry, std::slice::from_ref(&base)).unwrap();
        let mut received = 0;
        download::stage(
            entry,
            &source,
            &data.join("partial"),
            &client,
            &flag,
            |n, _| received = n,
        )
        .unwrap();
        assert_eq!(received, expected);
        fs::remove_file(data.join("partial")).unwrap();
    }
    retention::remove(&data).unwrap();
}
#[test]
#[ignore = "requires a local mainland installation"]
fn local_plan() {
    let data = temp();
    let base = PathBuf::from(std::env::var_os("WWBOX_GAME_ROOT").unwrap());
    let flag = AtomicBool::new(false);
    let plan = inspect(official(&data), &base, &FILES, false, &flag).unwrap();
    println!(
        "Estimated download: {} bytes, {} range files",
        plan.total,
        plan.work
            .iter()
            .filter(|(_, s)| matches!(s, Source::Edges(_)))
            .count()
    );
    official(&data).sync(&base, &flag).unwrap();
    let b = official(&data).sibling();
    let bplan = inspect(b, &base, b.files(), false, &flag).unwrap();
    println!(
        "Estimated Bilibili common download: {} bytes for {} files",
        bplan.total,
        b.files().len()
    );
    if plan.total == 0 {
        install(official(&data), &FILES, plan, &flag, &|_| {}).unwrap();
        assert!(ready(official(&data), &FILES));
        assert!(launcher::valid(
            &launch_path(&data, &base.join("Wuthering Waves.exe"), &flag).unwrap()
        ));
        remove_files(official(&data), &FILES).unwrap();
    }
    retention::remove(&data).unwrap();
}
