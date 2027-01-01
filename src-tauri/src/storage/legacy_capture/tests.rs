use super::*;
use tempfile::tempdir;

fn put(root: &Path, rel: &str, contents: &str) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    fs::write(path, contents).unwrap();
}

fn link(root: &Path, rel: &str, target: &Path) {
    let path = root.join(rel);
    fs::create_dir_all(path.parent().unwrap()).unwrap();
    junction::create(target, path).unwrap();
}

fn stamp(env: &Path, name: &str) {
    put(
        env,
        name,
        &serde_json::json!({"version":"4.0.0","stamp":"a".repeat(64)}).to_string(),
    );
}

#[test]
fn both_channels_unlink_resources_and_shared_binaries_without_touching_originals() {
    let tmp = tempdir().unwrap();
    let data = tmp.path().join("WwBoxData");
    let env = data.join("CaptureEnvironment");
    let original = tmp.path().join("game");
    put(&original, "Paks/keep.pak", "original");
    put(&original, "Wuthering Waves.exe", "private");
    for (name, marker) in [("game", "ready.json"), ("bilibili", "bilibili-ready.json")] {
        stamp(&env, marker);
        let channel = env.join(name);
        for path in [
            "Client/Binaries/Win64/updated.dll",
            "Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland/KRSDKRes/Bilibili/new.png",
            "Client/Plugins/NewPlugin/Binaries/Win64/updated.dll",
            "Client/Content/Aki/Cursor/CursorData",
            "Client/Config/Kuro/KuroLevelPrefabConfig.json",
            "Engine/Binaries/ThirdParty/CEF3/Win64/Resources/locales/ja.pak",
            "Engine/Extras/Redist/en-us/UE4PrereqSetup_x64.exe",
            "Engine/Plugins/Runtime/replacement.dll",
            "Engine/Content/SlateDebug/Fonts/LastResort.TTF",
            "ClearThirdParty.exe",
        ] {
            put(&channel, path, "updated");
        }
        fs::hard_link(
            original.join("Wuthering Waves.exe"),
            channel.join("Wuthering Waves.exe"),
        )
        .unwrap();
        for path in [
            "Client/Content/Paks",
            "Client/Content/SD",
            "Client/Saved/Resources/4.0.0/Lang_zh/Base",
            "Client/Saved/Resources/4.0.0/Option_Pack_XLB_SD/4.0.13",
            "Client/Saved/Resources/4.0.0/RoleVoice/role_lang_test_zh/Base",
            "Client/Saved/Resources/Video/sd/Paks/512_1",
        ] {
            link(&channel, path, &original.join("Paks"));
        }
        for path in [
            "Client/Saved/Resources/Video/sd/3.8.0/VideoManifest.json",
            "Client/Saved/Resources/4.0.0/Mount/MountResource_SD.txt",
            "Client/Saved/Resources/4.0.0/ResManifest/ManifestOption_Pack_XLB_4.0.13.txt",
            "Client/Saved/Resources/4.0.0/ResManifest/ManifestAggregated_4.0.8.txt",
            "Client/Saved/LauncherBridge/PackageState.json",
        ] {
            put(&channel, path, "{}");
        }
    }
    put(&env, "file.partial", "partial");
    clean(&data).unwrap();
    assert!(!env.exists());
    assert_eq!(
        fs::read(original.join("Paks/keep.pak")).unwrap(),
        b"original"
    );
    assert_eq!(
        fs::read(original.join("Wuthering Waves.exe")).unwrap(),
        b"private"
    );
    clean(&data).unwrap();
}

#[test]
fn unknown_files_saves_and_account_data_are_preserved() {
    let tmp = tempdir().unwrap();
    let data = tmp.path();
    let env = data.join("CaptureEnvironment");
    stamp(&env, "ready.json");
    let keep = [
        "settings.json",
        "accounts/1.json",
        "quests/1.json",
        "WeGame/keep",
        "AuxiliarySdk/keep",
        "CaptureEnvironment/unrelated",
        "CaptureEnvironment/game/user.txt",
        "CaptureEnvironment/game/Client/Binaries/Win64/local-notes.txt",
        "CaptureEnvironment/game/Client/Binaries/Win64/accountId_tag",
        "CaptureEnvironment/game/Client/Binaries/Win64/TDData-data.db",
        "CaptureEnvironment/game/Client/Binaries/Win64/other/private.dll",
        "CaptureEnvironment/game/Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland/login.json",
        "CaptureEnvironment/game/Client/Binaries/Win64/ThirdParty/KrPcSdk_Mainland/LocalStorage/data.dat",
        "CaptureEnvironment/game/Client/Config/Personal/settings.json",
        "CaptureEnvironment/game/Client/Content/Other/user.pak",
        "CaptureEnvironment/game/Client/Saved/LocalStorage/LocalStorage.db",
        "CaptureEnvironment/game/Client/Saved/Config/login.ini",
        "CaptureEnvironment/game/Client/Saved/SaveGames/player.sav",
        "CaptureEnvironment/game/Client/Saved/Resources/4.0.0/notes.txt",
        "CaptureEnvironment/game/Client/Saved/Resources/4.0.0/ResManifest/ManifestOption_Pack_backup.txt",
        "CaptureEnvironment/game/Client/Saved/Resources/Video/VideoManifest.json",
        "CaptureEnvironment/bilibili/Wuthering Waves.exe",
    ];
    for path in keep {
        put(data, path, "changed");
    }
    let unknown = env.join("game/Client/Saved/Resources/Video/unknown");
    fs::create_dir_all(&unknown).unwrap();
    put(&env, "game/Wuthering Waves.exe", "private");
    clean(data).unwrap();
    assert!(unknown.is_dir());
    assert!(!env.join("game/Wuthering Waves.exe").exists());
    assert!(!env.join("ready.json").exists());
    for path in keep {
        assert_eq!(fs::read(data.join(path)).unwrap(), b"changed", "{path}");
    }
}

#[test]
fn physical_game_resources_veto_the_entire_channel() {
    for bundle in BUNDLES {
        let tmp = tempdir().unwrap();
        let env = tmp.path().join("CaptureEnvironment");
        stamp(&env, "ready.json");
        put(&env, "game/Wuthering Waves.exe", "private");
        let package = format!("game/Client/Content/{bundle}/real.pak");
        put(&env, &package, "original");
        clean(tmp.path()).unwrap();
        assert!(env.join("ready.json").exists());
        assert_eq!(
            fs::read(env.join("game/Wuthering Waves.exe")).unwrap(),
            b"private"
        );
        assert_eq!(fs::read(env.join(package)).unwrap(), b"original");
    }
}

#[test]
fn broken_resource_junction_is_removed_but_unrelated_link_is_preserved() {
    let tmp = tempdir().unwrap();
    let env = tmp.path().join("CaptureEnvironment");
    stamp(&env, "ready.json");
    let original = tmp.path().join("missing");
    fs::create_dir(&original).unwrap();
    link(&env, "game/Client/Content/Paks", &original);
    link(&env, "game/Client/Content/Other", &original);
    let unrelated = "game/Client/Saved/Resources/4.0.0/Resource/Other";
    link(&env, unrelated, &original);
    fs::remove_dir(original).unwrap();
    clean(tmp.path()).unwrap();
    assert!(metadata(&env.join(unrelated)).unwrap().is_some());
    assert!(
        metadata(&env.join("game/Client/Content/Paks"))
            .unwrap()
            .is_none()
    );
    assert!(
        metadata(&env.join("game/Client/Content/Other"))
            .unwrap()
            .is_some()
    );
}

#[test]
fn no_descent_through_redirected_roots_or_ancestors() {
    for redirect in [
        "",
        "CaptureEnvironment",
        "CaptureEnvironment/game",
        "CaptureEnvironment/game/Client",
        "CaptureEnvironment/game/Client/Binaries",
        "CaptureEnvironment/game/Client/Binaries/Win64",
    ] {
        let tmp = tempdir().unwrap();
        let data = tmp.path().join("WwBoxData-dev");
        let external = tmp.path().join("original");
        let full = Path::new("CaptureEnvironment/game/Client/Binaries/Win64/file.dll");
        let tail = full.strip_prefix(redirect).unwrap();
        put(&external, tail.to_str().unwrap(), "private");
        link(&data, redirect, &external);
        let env = data.join("CaptureEnvironment");
        stamp(&env, "ready.json");
        clean(&data).unwrap();
        assert_eq!(
            fs::read(external.join(tail)).unwrap(),
            b"private",
            "{redirect}"
        );
    }
}

#[test]
fn invalid_or_missing_ownership_never_authorizes_deletion() {
    let tmp = tempdir().unwrap();
    let data = tmp.path();
    let env = data.join("CaptureEnvironment");
    fs::create_dir(&env).unwrap();
    clean(data).unwrap();
    assert!(env.exists());
    put(&env, "game/Wuthering Waves.exe", "private");
    put(&env, "file.partial", "unknown");
    clean(data).unwrap();
    put(&env, "ready.json", "{}");
    clean(data).unwrap();
    assert!(env.join("game/Wuthering Waves.exe").exists());
    assert!(env.join("file.partial").exists());
    assert!(env.join("ready.json").exists());
}

#[test]
fn conflicting_channel_config_overrides_a_stale_stamp() {
    let tmp = tempdir().unwrap();
    let env = tmp.path().join("CaptureEnvironment");
    stamp(&env, "ready.json");
    put(
        &env,
        "game/launcherDownloadConfig.json",
        r#"{"appId":"10004","version":"","state":"","bundles":{}}"#,
    );
    put(&env, "game/Client/Binaries/Win64/original.dll", "original");
    clean(tmp.path()).unwrap();
    assert!(env.join("ready.json").exists());
    assert!(env.join("game/Client/Binaries/Win64/original.dll").exists());
}

#[test]
fn nested_plugin_junction_and_its_target_are_preserved() {
    let tmp = tempdir().unwrap();
    let env = tmp.path().join("CaptureEnvironment");
    let game = tmp.path().join("game");
    stamp(&env, "ready.json");
    put(&game, "Binaries/game.dll", "original");
    link(&env, "game/Client/Plugins/External", &game);
    put(&env, "game/Client/Plugins/Private/plugin.dll", "updated");
    clean(tmp.path()).unwrap();
    assert!(!env.join("game/Client/Plugins/Private").exists());
    assert!(junction::exists(env.join("game/Client/Plugins/External")).unwrap());
    assert_eq!(
        fs::read(game.join("Binaries/game.dll")).unwrap(),
        b"original"
    );
}

#[test]
fn interrupted_preparation_uses_private_markers_but_never_the_source_path() {
    let tmp = tempdir().unwrap();
    let data = tmp.path();
    let env = data.join("CaptureEnvironment");
    put(data, "original/keep", "original");
    put(
        &env,
        "game/resource-source.json",
        &serde_json::to_string(&data.join("original")).unwrap(),
    );
    put(
        &env,
        "game/launcherDownloadConfig.json",
        r#"{"appId":"10003","version":"","state":"","bundles":{}}"#,
    );
    put(&env, "file.partial", "incomplete");
    clean(data).unwrap();
    assert!(!env.exists());
    assert_eq!(fs::read(data.join("original/keep")).unwrap(), b"original");
}

#[test]
fn locked_file_is_retried_and_does_not_block_the_other_channel() {
    let tmp = tempdir().unwrap();
    let env = tmp.path().join("CaptureEnvironment");
    for (name, marker) in [("game", "ready.json"), ("bilibili", "bilibili-ready.json")] {
        stamp(&env, marker);
        put(&env.join(name), "Wuthering Waves.exe", "private");
    }
    let lock = File::options()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(env.join("game/Wuthering Waves.exe"))
        .unwrap();
    assert!(clean(tmp.path()).is_err());
    assert!(env.join("ready.json").exists());
    assert!(!env.join("bilibili").exists());
    drop(lock);
    clean(tmp.path()).unwrap();
    assert!(!env.exists());
}
