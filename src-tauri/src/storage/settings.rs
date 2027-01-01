use super::{read, write};
use anyhow::{Result, ensure};
use serde_json::{Value, json};
use std::path::Path;
use wuwa_protocol::{DesktopSettings, Language};

#[derive(Clone, serde::Serialize, serde::Deserialize)]
pub struct Settings {
    #[serde(flatten)]
    pub desktop: DesktopSettings,
    pub zoom: f64,
}

impl Settings {
    pub fn save(&self, dir: &Path) -> Result<()> {
        write(&dir.join("settings.json"), &serde_json::to_value(self)?)
    }
}

pub fn settings(dir: &Path) -> Result<Settings> {
    Ok(serde_json::from_value(load(dir)?)?)
}

// The WebView2 prompt only needs the language, even if other preferences are invalid.
pub fn saved_language(dir: &Path) -> Language {
    load(dir)
        .ok()
        .and_then(|mut v| serde_json::from_value(v["language"].take()).ok())
        .unwrap_or(Language::Auto)
}

fn load(dir: &Path) -> Result<Value> {
    let path = dir.join("settings.json");
    let mut value = if path.exists() {
        read(&path)?
    } else {
        json!({})
    };
    ensure!(value.is_object(), "invalid settings");
    for (key, default) in [
        ("gamePath", json!("")),
        ("language", json!("auto")),
        ("theme", json!("auto")),
        ("zoom", json!(1.0)),
    ] {
        if value.get(key).is_none() {
            value[key] = default;
        }
    }
    Ok(value)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn missing_settings_keep_desktop_defaults_and_flat_wire_format() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let settings = settings(&dir).unwrap();
        assert_eq!(
            serde_json::to_value(settings).unwrap(),
            json!({
                "gamePath":"", "language":"auto", "theme":"auto", "zoom":1.0
            })
        );
    }
    #[test]
    fn saving_legacy_settings_preserves_the_path_and_preferences() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let path = dir.join("settings.json");
        let expected = json!({
            "gamePath": "D:/Games/Wuthering Waves.exe", "language": "en", "theme": "dark", "zoom": 1.25
        });
        let mut legacy = expected.clone();
        legacy["quality"] = json!("hd");
        write(&path, &legacy).unwrap();
        settings(&dir).unwrap().save(&dir).unwrap();
        assert_eq!(read(&path).unwrap(), expected);
        std::fs::remove_dir_all(dir).unwrap();
    }
}
