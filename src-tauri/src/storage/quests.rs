use super::{AccountsLock, delete_archive_file, read, valid_uid, write};
use anyhow::{Result, ensure};
use chrono::DateTime;
use serde_json::Value;
use std::{fs, path::Path};
#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct QuestArchive {
    schema_version: u8,
    kind: String,
    uid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    captured_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    resource_fingerprint: Option<String>,
    finished_quest_ids: Vec<i32>,
    manual_overrides: std::collections::BTreeMap<i32, bool>,
}

impl QuestArchive {
    fn name(&self) -> Result<&str> {
        ensure!(
            self.schema_version == 2 && self.kind == "quest-progress",
            "unsupported quest archive"
        );
        ensure!(
            self.uid.as_deref().is_none_or(valid_uid),
            "invalid quest UID"
        );
        if let Some(at) = &self.updated_at {
            DateTime::parse_from_rfc3339(at)?;
        }
        ensure!(
            self.finished_quest_ids
                .iter()
                .chain(self.manual_overrides.keys())
                .all(|id| *id > 0),
            "invalid quest ID"
        );
        Ok(self.uid.as_deref().unwrap_or("default"))
    }
    fn save(&self, dir: &Path) -> Result<()> {
        write(
            &dir.join("quests").join(format!("{}.json", self.name()?)),
            &serde_json::to_value(self)?,
        )
    }
}

pub fn quest_archives(dir: &Path) -> Result<Value> {
    let _lock = AccountsLock::new()?;
    let folder = dir.join("quests");
    fs::create_dir_all(&folder)?;
    let mut records = serde_json::Map::new();
    for entry in fs::read_dir(folder)? {
        let entry = entry?;
        let path = entry.path();
        if !entry.file_type()?.is_file()
            || path.extension().and_then(|v| v.to_str()) != Some("json")
        {
            continue;
        }
        let archive: QuestArchive = serde_json::from_value(read(&path)?)?;
        ensure!(
            path.file_stem().and_then(|v| v.to_str()) == Some(archive.name()?),
            "quest filename mismatch"
        );
        let key = archive
            .uid
            .as_ref()
            .map(|uid| format!("uid:{uid}"))
            .unwrap_or_else(|| "default".into());
        records.insert(key, serde_json::to_value(archive)?);
    }
    Ok(Value::Object(records))
}

pub fn write_quest_archive(dir: &Path, data: QuestArchive) -> Result<()> {
    let _lock = AccountsLock::new()?;
    data.save(dir)
}

pub fn delete_quest_archive(dir: &Path, key: &str) -> Result<()> {
    delete_archive_file(&dir.join("quests"), key)
}

pub fn save_finished_quests(
    dir: &Path,
    uid: &str,
    at: &str,
    fingerprint: &str,
    ids: &[i32],
) -> Result<()> {
    let _lock = AccountsLock::new()?;
    ensure!(
        valid_uid(uid) && !ids.is_empty(),
        "missing UID or finished quests"
    );
    let path = dir.join("quests").join(format!("{uid}.json"));
    let mut overrides = if path.try_exists()? {
        let previous: QuestArchive = serde_json::from_value(read(&path)?)?;
        ensure!(previous.name()? == uid, "quest UID mismatch");
        previous.manual_overrides
    } else {
        Default::default()
    };
    // Fresh game data supersedes manual unchecks. Keep player-confirmed hidden quests.
    overrides.retain(|_, done| *done);
    QuestArchive {
        schema_version: 2,
        kind: "quest-progress".into(),
        uid: Some(uid.into()),
        updated_at: Some(at.into()),
        captured_at: Some(at.into()),
        resource_fingerprint: Some(fingerprint.into()),
        finished_quest_ids: ids.to_vec(),
        manual_overrides: overrides,
    }
    .save(dir)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn deleting_quest_archive_preserves_achievements_and_other_quests() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let at = "2026-12-29T10:00:00Z";
        let account = json!({"schemaVersion":3,"complete":true,"uid":"123","capturedAt":at,"count":0,"completedCount":0,"achievements":[]});
        crate::storage::write_archive(&dir, &account).unwrap();
        let default = json!({"schemaVersion":2,"kind":"quest-progress","uid":null,"finishedQuestIds":[1],"manualOverrides":{}});
        write_quest_archive(&dir, serde_json::from_value(default.clone()).unwrap()).unwrap();
        save_finished_quests(&dir, "123", at, "test", &[2]).unwrap();
        save_finished_quests(&dir, "456", at, "test", &[3]).unwrap();

        assert!(delete_quest_archive(&dir, "uid:../accounts/123").is_err());
        delete_quest_archive(&dir, "uid:123").unwrap();
        let files = quest_archives(&dir).unwrap();
        assert!(files.get("uid:123").is_none());
        assert_eq!(files["default"], default);
        assert_eq!(files["uid:456"]["finishedQuestIds"], json!([3]));
        assert_eq!(crate::storage::archives(&dir).unwrap()["uid:123"], account);
        delete_quest_archive(&dir, "default").unwrap();
        assert!(quest_archives(&dir).unwrap().get("default").is_none());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn quest_recapture_isolated_by_uid_preserves_manual_completions() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        let at = "2026-12-29T10:00:00Z";
        let data = json!({"schemaVersion":2,"kind":"quest-progress","uid":"123","finishedQuestIds":[1],"manualOverrides":{"2":true,"3":false}});
        write_quest_archive(&dir, serde_json::from_value(data.clone()).unwrap()).unwrap();
        save_finished_quests(&dir, "456", at, "test", &[7]).unwrap();
        assert!(save_finished_quests(&dir, "123", at, "test", &[]).is_err());
        assert!(save_finished_quests(&dir, "../123", at, "test", &[1]).is_err());
        assert_eq!(quest_archives(&dir).unwrap()["uid:123"], data);
        save_finished_quests(&dir, "123", at, "test", &[1, 3]).unwrap();
        let files = quest_archives(&dir).unwrap();
        assert_eq!(files["uid:123"]["finishedQuestIds"], json!([1, 3]));
        assert_eq!(files["uid:123"]["manualOverrides"], json!({"2":true}));
        assert_eq!(files["uid:123"]["capturedAt"], at);
        assert_eq!(files["uid:456"]["finishedQuestIds"], json!([7]));
        fs::remove_dir_all(dir).unwrap();
    }
}
