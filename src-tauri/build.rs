fn main() {
    println!("cargo:rerun-if-changed=tauri.conf.json");
    let config: serde_json::Value =
        serde_json::from_str(include_str!("tauri.conf.json")).expect("Read Tauri config");
    let minimum = config["bundle"]["windows"]["minimumWebview2Version"]
        .as_str()
        .expect("Missing minimumWebview2Version");
    assert!(
        minimum.split('.').count() == 4
            && minimum.split('.').all(|part| part.parse::<u32>().is_ok()),
        "Expected a four-part minimumWebview2Version"
    );
    println!("cargo:rustc-env=MINIMUM_WEBVIEW2_VERSION={minimum}");

    println!("cargo:rerun-if-changed=app.manifest");
    if std::env::var("PROFILE").as_deref() != Ok("debug") {
        println!("cargo:rerun-if-changed=../dist/version.txt");
        println!("cargo:rerun-if-changed=../dist/native-locales.json");
    }
    let windows = tauri_build::WindowsAttributes::new().app_manifest(include_str!("app.manifest"));
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("Tauri build");
}
