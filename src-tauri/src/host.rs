use crate::{
    capture::Operations,
    launcher, locale,
    storage::{self, Settings},
    updates,
};
use anyhow::Result;
use std::{
    path::PathBuf,
    sync::{Arc, Mutex, atomic::AtomicBool},
};
use wuwa_protocol::{DesktopSettings, HostInfo, Language};

pub struct Host {
    pub app: tauri::AppHandle,
    pub dir: PathBuf,
    pub settings: Mutex<Settings>,
    pub frontend: Arc<updates::Frontend>,
    pub native: updates::Native,
    pub operations: Mutex<Operations>,
    pub close_when_idle: AtomicBool,
}
impl Host {
    pub fn info(&self) -> HostInfo {
        HostInfo {
            native_version: self.app.package_info().version.to_string(),
            protocol_major: updates::PROTOCOL,
            capabilities: updates::capabilities(),
            frontend_version: self.frontend.version(),
            updates_configured: updates::ENABLED,
            native_install_allowed: !cfg!(debug_assertions),
            system_language: locale::resolved_language(Language::Auto),
        }
    }
    pub fn new(app: tauri::AppHandle) -> Result<Self> {
        let dir = storage::data_dir()?;
        let mut settings = storage::settings(&dir)?;
        settings.desktop.game_path = launcher::normalize(settings.desktop.game_path);
        let frontend = updates::Frontend::new(&dir)?;
        Ok(Self {
            app,
            dir,
            settings: Mutex::new(settings),
            frontend,
            native: updates::Native::default(),
            operations: Mutex::new(Operations::new()),
            close_when_idle: AtomicBool::new(false),
        })
    }
    pub fn text(&self, group: &str, key: &str) -> String {
        let language = self.settings.lock().unwrap().desktop.language;
        let locale = locale::native_locale(language);
        locale[group][key].as_str().unwrap_or(key).to_owned()
    }
    pub fn save_settings(
        &self,
        change: impl FnOnce(&mut DesktopSettings),
    ) -> Result<DesktopSettings> {
        let mut settings = self.settings.lock().unwrap();
        let mut next = settings.clone();
        change(&mut next.desktop);
        next.save(&self.dir)?;
        *settings = next;
        Ok(settings.desktop.clone())
    }
}
