use std::path::Path;
use wuwa_game_local::{
    launcher,
    local_quests::{self, LocalQuests},
};
use wuwa_protocol::*;

fn read_game<T>(
    request: GamePathRequest,
    read: impl FnOnce(&Path) -> anyhow::Result<T>,
) -> anyhow::Result<T> {
    let root = launcher::game_root(Path::new(&request.game_path))
        .ok_or_else(|| HostError::new(ErrorCode::InvalidGamePath))?;
    read(root)
}

async fn run_capture<T: Send + 'static>(
    window: &tauri::WebviewWindow,
    request: GamePathRequest,
    read: impl FnOnce(&Path) -> anyhow::Result<T> + Send + 'static,
) -> Result<T, HostError> {
    super::run_async(window, async move |host| {
        host.begin_capture()?;
        let result = tauri::async_runtime::spawn_blocking(move || read_game(request, read)).await;
        host.end_capture();
        result?
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn quest_local_read(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<LocalQuests, HostError> {
    run_capture(&window, request, |root| Ok(local_quests::read(root))).await
}

fn read_achievements(
    root: &Path,
    game_running: impl FnOnce() -> std::io::Result<bool>,
) -> anyhow::Result<NetworkCapture> {
    use GameChannel::*;
    match launcher::channel_at_root(root) {
        Official | WeGame | Bilibili => {}
        Global | GlobalOfficial | GlobalEpic | GlobalSteam => {
            return Err(HostError::new(ErrorCode::GlobalUnsupported).into());
        }
        Unknown => return Err(HostError::new(ErrorCode::UnknownGameChannel).into()),
    }
    if game_running()? {
        return Err(HostError::new(ErrorCode::GameRunning).into());
    }
    Ok(wuwa_game_client::capture(root).map_err(|error| {
        let (code, diagnostic) = match error {
            wuwa_game_client::ClientError::Credentials(message) => {
                (ErrorCode::InvalidCredentials, message)
            }
            wuwa_game_client::ClientError::Network(message) => (ErrorCode::NetworkFailed, message),
        };
        HostError {
            code,
            diagnostic: Some(diagnostic),
        }
    })?)
}

/// Direct network capture: reads the SDK credential from the game's own logs,
/// logs in against the login server and pulls achievements, chest and explore
/// progress over the game protocol without launching the game.
#[tauri::command]
#[specta::specta]
pub async fn achievement_network_read(
    window: tauri::WebviewWindow,
    request: GamePathRequest,
) -> Result<NetworkCapture, HostError> {
    run_capture(&window, request, |root| {
        read_achievements(root, launcher::game_running)
    })
    .await
}

#[tauri::command]
#[specta::specta]
pub async fn state_get(window: tauri::WebviewWindow) -> Result<DesktopState, HostError> {
    super::run(&window, |host| Ok(host.snapshot()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn capture_checks_path_then_channel_then_process_then_credentials() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        let game = root.join("Wuthering Waves.exe");
        let request = || GamePathRequest {
            game_path: game.to_string_lossy().into_owned(),
        };
        let failure = |running: Option<bool>| {
            read_game(request(), |root| {
                read_achievements(root, || Ok(running.expect("process check must be skipped")))
            })
            .unwrap_err()
            .downcast::<HostError>()
            .unwrap()
            .code
        };
        assert_eq!(failure(None), ErrorCode::InvalidGamePath);

        let client = root.join("Client/Binaries/Win64/Client-Win64-Shipping.exe");
        fs::create_dir_all(client.parent().unwrap()).unwrap();
        fs::write(client, []).unwrap();
        fs::write(&game, []).unwrap();
        assert_eq!(failure(None), ErrorCode::UnknownGameChannel);

        let manifest = root.join("launcherDownloadConfig.json");
        fs::write(&manifest, r#"{"appId":50004}"#).unwrap();
        assert_eq!(failure(None), ErrorCode::GlobalUnsupported);
        let quests = read_game(request(), |root| Ok(local_quests::read(root))).unwrap();
        assert!(matches!(quests, LocalQuests::Unavailable));

        fs::write(&manifest, r#"{"appId":10003}"#).unwrap();
        assert_eq!(failure(Some(true)), ErrorCode::GameRunning);
        assert_eq!(failure(Some(false)), ErrorCode::InvalidCredentials);
    }
}
