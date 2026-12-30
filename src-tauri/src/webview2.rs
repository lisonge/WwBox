use crate::storage;
use rfd::{MessageButtons, MessageDialog, MessageDialogResult, MessageLevel};
use std::path::Path;
use wuwa_protocol::Language;

const MINIMUM: &str = env!("MINIMUM_WEBVIEW2_VERSION");
const DOWNLOAD_URL: &str = "https://go.microsoft.com/fwlink/?linkid=2124701";

fn version_parts(version: &str) -> Option<[u32; 4]> {
    // The WebView2 loader can append a channel name, e.g. " Beta".
    version
        .split_whitespace()
        .next()?
        .split('.')
        .map(str::parse)
        .collect::<Result<Vec<_>, _>>()
        .ok()?
        .try_into()
        .ok()
}

#[derive(Debug, PartialEq)]
enum Issue<'a> {
    Missing,
    Unrecognized,
    Outdated(&'a str),
}

fn runtime_issue<'a>(current: Option<&'a str>, minimum: &str) -> Option<Issue<'a>> {
    let Some(version) = current.filter(|s| !s.is_empty()) else {
        return Some(Issue::Missing);
    };
    let Some(parts) = version_parts(version) else {
        return Some(Issue::Unrecognized);
    };
    (parts < version_parts(minimum).expect("Invalid minimumWebview2Version"))
        .then_some(Issue::Outdated(version))
}

pub fn check_runtime(data: &Path) -> bool {
    let version = tauri::webview_version()
        .inspect_err(|error| eprintln!("WebView2 Runtime unavailable: {error}"))
        .ok();
    let Some(issue) = runtime_issue(version.as_deref(), MINIMUM) else {
        return true;
    };
    let language = storage::settings(data)
        .ok()
        .and_then(|settings| serde_json::from_value(settings["language"].clone()).ok())
        .unwrap_or(Language::Auto);
    show_prompt(issue, language);
    false
}

fn show_prompt(issue: Issue<'_>, language: Language) {
    let locale = storage::native_locale(language);
    let title = locale["common"]["desktopTitle"].as_str().unwrap();
    let text = |key: &str| locale["native"][key].as_str().unwrap();
    let reason = match issue {
        Issue::Missing => text("webView2Missing").to_owned(),
        Issue::Unrecognized => text("webView2CheckFailed").to_owned(),
        Issue::Outdated(version) => text("webView2Outdated")
            .replace("{{current}}", version)
            .replace("{{minimum}}", MINIMUM),
    };
    let ask = |description: String, action: &str| {
        MessageDialog::new()
            .set_title(title)
            .set_level(MessageLevel::Warning)
            .set_description(description)
            .set_buttons(MessageButtons::OkCancelCustom(
                action.to_owned(),
                text("quitApplication").to_owned(),
            ))
            .show()
            == MessageDialogResult::Custom(action.to_owned())
    };
    let description = format!("{reason}\n\n{}", text("webView2InstallDetails"));
    if !ask(description, text("webView2Download")) {
        return;
    }
    if let Err(error) = open::that_detached(DOWNLOAD_URL) {
        eprintln!("Failed to open the WebView2 download URL: {error}");
        let description = format!("{}\n\n{DOWNLOAD_URL}", text("webView2OpenFailed"));
        if !ask(description, text("webView2CopyLink")) {
            return;
        }
        let message = match arboard::Clipboard::new().and_then(|mut c| c.set_text(DOWNLOAD_URL)) {
            Ok(()) => text("webView2LinkCopied"),
            Err(error) => {
                eprintln!("Failed to copy the WebView2 download URL: {error}");
                text("webView2CopyFailed")
            }
        };
        MessageDialog::new()
            .set_title(title)
            .set_description(format!("{message}\n\n{DOWNLOAD_URL}"))
            .set_buttons(MessageButtons::OkCustom(text("quitApplication").to_owned()))
            .show();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn compares_numeric_versions_including_channel_suffixes() {
        let minimum = "100.0.12.3";
        for version in ["99.9.100.1", "100.0.9.30", "100.0.12.2"] {
            assert_eq!(
                runtime_issue(Some(version), minimum),
                Some(Issue::Outdated(version))
            );
        }
        for version in [minimum, "100.0.12.10 Beta", "101.0.0.0"] {
            assert_eq!(runtime_issue(Some(version), minimum), None);
        }
        assert_eq!(runtime_issue(Some(MINIMUM), MINIMUM), None);
    }

    #[test]
    fn blocks_missing_and_unrecognized_runtimes() {
        assert_eq!(runtime_issue(None, MINIMUM), Some(Issue::Missing));
        assert_eq!(runtime_issue(Some(""), MINIMUM), Some(Issue::Missing));
        for version in ["bad", "100.0", "100.0.broken.1"] {
            assert_eq!(
                runtime_issue(Some(version), MINIMUM),
                Some(Issue::Unrecognized)
            );
        }
    }
}
