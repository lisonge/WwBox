use serde_json::Value;
pub fn native_locale(language: wuwa_protocol::Language) -> Value {
    let language = resolved_language(language);
    let mut locales = native_locales();
    let key = if locales.get(&language).is_some() {
        &language
    } else {
        "en"
    };
    locales[key].take()
}

fn native_locales() -> Value {
    #[cfg(debug_assertions)]
    {
        crate::storage::read(&crate::debug_ui::directory().join("native-locales.json"))
            .expect("Debug native locales. Run mise exec -- pnpm build:ui")
    }
    #[cfg(not(debug_assertions))]
    {
        serde_json::from_str(include_str!("../../dist/native-locales.json")).unwrap()
    }
}

pub fn resolved_language(language: wuwa_protocol::Language) -> String {
    if language != wuwa_protocol::Language::Auto {
        return language.as_str().to_owned();
    }
    let locale = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER)
        .open_subkey("Control Panel\\International")
        .ok()
        .and_then(|k| k.get_value::<String, _>("LocaleName").ok())
        .unwrap_or_else(|| "en".into());
    language_for_locale(&locale)
}

fn language_for_locale(locale: &str) -> String {
    let locale = locale.to_ascii_lowercase();
    let mut parts = locale.split('-');
    let base = parts.next().unwrap_or("en");
    let language = if base == "zh" {
        match parts.next() {
            Some("hant" | "tw" | "hk" | "mo") => "zh-TW",
            _ => "zh-CN",
        }
    } else {
        base
    };
    if native_locales().get(language).is_some() {
        language
    } else {
        "en"
    }
    .to_owned()
}

#[cfg(test)]
mod language_tests {
    use super::*;
    #[test]
    fn resolves_supported_locales_and_chinese_scripts() {
        for (locale, expected) in [
            ("zh-SG", "zh-CN"),
            ("zh-Hans-CN", "zh-CN"),
            ("zh-Hant-HK", "zh-TW"),
            ("ZH-tw", "zh-TW"),
            ("zh-MO", "zh-TW"),
            ("ja-JP", "ja"),
            ("pt-BR", "pt"),
            ("xx-ZZ", "en"),
        ] {
            assert_eq!(language_for_locale(locale), expected, "{locale}");
        }
    }
}
