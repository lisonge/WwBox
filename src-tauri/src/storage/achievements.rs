use super::{AccountsLock, archive_path, delete_archive_file, read, valid_uid, write};
use anyhow::{Context, Result, ensure};
use chrono::DateTime;
use serde_json::{Value, json};
use std::{fs, path::Path};
use wuwa_protocol::HistoryEntry;

fn describe(value: &Value) -> Result<HistoryEntry> {
    let uid = value["uid"].as_str().context("missing UID")?;
    ensure!(valid_uid(uid), "invalid UID");
    let timestamp = value["capturedAt"]
        .as_str()
        .context("missing capture time")?;
    let parsed = DateTime::parse_from_rfc3339(timestamp)?;
    let ticks = parsed.timestamp() as i128 * 10_000_000
        + parsed.timestamp_subsec_nanos() as i128 / 100
        + 621355968000000000;
    let count = value["count"].as_u64().context("missing count")?;
    let completed = value["completedCount"]
        .as_u64()
        .context("missing completed count")?;
    ensure!(
        value["schemaVersion"] == 3 && value["complete"] == true,
        "unsupported export version"
    );
    ensure!(
        value["achievements"]
            .as_array()
            .is_some_and(|a| a.len() as u64 == count)
            && completed <= count,
        "invalid achievement count"
    );

    Ok(HistoryEntry {
        id: format!("{uid}-{ticks}"),
        uid: uid.to_owned(),
        exported_at: timestamp.to_owned(),
        completed_count: completed.try_into()?,
        total_count: count.try_into()?,
        star_count: None,
    })
}
fn snapshot(path: &Path) -> Result<(HistoryEntry, Value)> {
    ensure!(
        !fs::symlink_metadata(path)?.file_type().is_symlink(),
        "linked account file"
    );
    let data = read(path)?;
    let entry = describe(&data)?;
    ensure!(
        path.file_stem().and_then(|s| s.to_str()) == Some(entry.uid.as_str()),
        "account filename mismatch"
    );
    Ok((entry, data))
}
pub fn history(dir: &Path) -> Result<Vec<HistoryEntry>> {
    let _lock = AccountsLock::new()?;
    let accounts = dir.join("accounts");
    fs::create_dir_all(&accounts)?;
    let mut entries = fs::read_dir(accounts)?
        .filter_map(|p| snapshot(&p.ok()?.path()).ok())
        .map(|(mut entry, data)| -> Result<_> {
            // Only history requires a numeric star count. Raw archives retain unknown fields.
            entry.star_count = serde_json::from_value(data["starCount"].clone())?;
            Ok(entry)
        })
        .collect::<Result<Vec<_>>>()?;

    entries.sort_by(|a, b| {
        b.id.split('-')
            .nth(1)
            .cmp(&a.id.split('-').nth(1))
            .then_with(|| a.uid.cmp(&b.uid))
    });
    Ok(entries)
}
pub fn archives(dir: &Path) -> Result<Value> {
    let _lock = AccountsLock::new()?;
    let mut records = serde_json::Map::new();
    let folder = dir.join("accounts");
    fs::create_dir_all(&folder)?;
    for file in fs::read_dir(folder)? {
        let path = file?.path();
        if path.file_name().and_then(|s| s.to_str()) == Some("default.json") {
            records.insert("default".into(), read(&path)?);
        } else if let Ok((entry, data)) = snapshot(&path) {
            records.insert(format!("uid:{}", entry.uid), data);
        }
    }
    Ok(Value::Object(records))
}

pub fn write_archive(dir: &Path, value: &Value) -> Result<()> {
    let _lock = AccountsLock::new()?;
    let key = if value["uid"].is_null() {
        let mut checked = value.clone();
        checked["uid"] = json!("1");
        describe(&checked)?;
        "default".to_owned()
    } else {
        format!("uid:{}", describe(value)?.uid)
    };
    write(&archive_path(&dir.join("accounts"), &key)?, value)
}
pub fn delete_archive(dir: &Path, key: &str) -> Result<()> {
    delete_archive_file(&dir.join("accounts"), key)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn unified_archives_replace_and_preserve_default() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let mut data = json!({"schemaVersion":3,"complete":true,"uid":"12345","capturedAt":"2026-01-01T00:00:00Z","count":0,"completedCount":0,"achievements":[]});
        write_archive(&dir, &data).unwrap();
        let mut default = data.clone();
        default["uid"] = Value::Null;
        write_archive(&dir, &default).unwrap();
        data["capturedAt"] = json!("2025-01-01T00:00:00Z");
        write_archive(&dir, &data).unwrap();
        let records = archives(&dir).unwrap();
        assert_eq!(records["uid:12345"], data);
        assert_eq!(records["default"], default);
        let mut partial = data.clone();
        partial["complete"] = json!(false);
        assert!(write_archive(&dir, &partial).is_err());
        assert_eq!(archives(&dir).unwrap()["uid:12345"], data);
        partial = data.clone();
        partial["schemaVersion"] = json!(2);
        assert!(write_archive(&dir, &partial).is_err());
        partial = data.clone();
        partial["uid"] = json!(12345);
        assert!(write_archive(&dir, &partial).is_err());
        assert_eq!(history(&dir).unwrap().len(), 1);
        let mut invalid = data.clone();
        invalid["uid"] = json!("../bad");
        assert!(write_archive(&dir, &invalid).is_err());
        assert!(delete_archive(&dir, "uid:../bad").is_err());
        delete_archive(&dir, "uid:12345").unwrap();
        assert!(archives(&dir).unwrap().get("uid:12345").is_none());
        assert_eq!(archives(&dir).unwrap()["default"], default);
        fs::remove_dir_all(dir).unwrap();
    }
}
