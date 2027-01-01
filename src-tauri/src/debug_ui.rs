use crate::{host::Host, net};
use std::{borrow::Cow, fs, path::PathBuf, sync::Arc, time::Duration};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};

pub const RELOAD_SHORTCUT: &str = r#"
    window.addEventListener('keydown', (event) => {
        if (event.ctrlKey && !event.altKey && !event.shiftKey && event.code === 'KeyR') {
            event.preventDefault()
            location.reload()
        }
    })
"#;

pub fn directory() -> PathBuf {
    let exe = std::env::current_exe().expect("Debug executable path");
    // Cargo puts the test executable in debug/deps.
    #[cfg(test)]
    let exe = exe.parent().unwrap();
    exe.with_file_name("frontend")
}

pub fn version() -> std::io::Result<String> {
    fs::read_to_string(directory().join("version.txt")).map(|s| s.trim().to_owned())
}

pub fn watch_builds(window: tauri::WebviewWindow, host: Arc<Host>) {
    // build:ui copies this file last, even when UI_VERSION is pinned.
    let marker = directory().join("version.txt");
    let mut loaded = marker.metadata().and_then(|m| m.modified()).ok();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(Duration::from_millis(500)).await;
            let Ok(modified) = marker.metadata().and_then(|m| m.modified()) else {
                continue;
            };
            if loaded == Some(modified) || host.is_busy() {
                continue;
            }
            loaded = Some(modified);
            if let Err(error) = window.reload() {
                tracing::warn!("Failed to reload Debug UI: {error}");
            }
        }
    });
}

pub struct DebugAssets(PathBuf);

impl DebugAssets {
    pub fn new() -> Self {
        let root = directory();
        assert!(
            root.join("index.html").is_file(),
            "Missing Debug UI at {}. Run mise exec -- pnpm build:ui",
            root.display()
        );
        Self(root)
    }
}

// Tauri handles URL decoding, SPA fallback and MIME types just as for embedded assets.
impl<R: tauri::Runtime> tauri::Assets<R> for DebugAssets {
    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        let path = net::relative(&self.0, key.as_ref().strip_prefix('/')?).ok()?;
        fs::read(path).ok().map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}
