fn main() {
    println!("cargo:rerun-if-changed=app.manifest");
    let mut manifest = std::fs::read_to_string("app.manifest").unwrap();
    if std::env::var("PROFILE").as_deref() == Ok("debug") {
        manifest = manifest.replace("requireAdministrator", "asInvoker");
    } else {
        println!("cargo:rerun-if-changed=../dist/version.txt");
        println!("cargo:rerun-if-changed=../dist/native-locales.json");
    }
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .windows_attributes(tauri_build::WindowsAttributes::new().app_manifest(manifest)),
    )
    .expect("Tauri build");
}
