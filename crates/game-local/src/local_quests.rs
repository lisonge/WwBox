use chrono::{Local, NaiveDateTime};
use regex::Regex;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use serde_json::Value;
use std::{collections::BTreeSet, fs, path::Path, sync::LazyLock};

fn log(root: &Path) -> std::io::Result<String> {
    let mut bytes = fs::read(root.join("Client/Saved/Logs/Client.log"))?;
    let start = if bytes.starts_with(&[239, 187, 191]) {
        3
    } else {
        0
    };
    if bytes.get(start) != Some(&b'[') {
        for b in &mut bytes[start..] {
            *b ^= if *b & 1 == 1 { 0xa5 } else { 0xef };
        }
    }
    Ok(String::from_utf8_lossy(&bytes[start..]).into_owned())
}

fn has_log_timestamp(line: &str) -> bool {
    let Some((time, _)) = line.strip_prefix('[').and_then(|s| s.split_once(']')) else {
        return false;
    };
    static TIMESTAMP: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"^[0-9]{4}[.-][0-9]{2}[.-][0-9]{2}[- T][0-9]{2}[.:][0-9]{2}[.:][0-9]{2}[:.][0-9]{3}$",
        )
        .unwrap()
    });
    TIMESTAMP.is_match(time)
}

fn current_uid(line: &str) -> Option<&str> {
    static UID: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)(?:设置\s*当前|\b(?:set\s*)?current)\s*uid\s*[:：=]?\s*(?:\[\s*uid\s*[:：=]\s*)?([1-9][0-9]*)(?:\]|\s|$)").unwrap()
    });
    let id = UID.captures(line)?.get(1)?.as_str();
    has_log_timestamp(line).then_some(id)
}

#[derive(Debug, serde::Serialize, specta::Type, PartialEq)]
#[serde(
    tag = "status",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum LocalQuests {
    Unavailable,
    Conflict,
    Ready {
        uid: String,
        captured_at: String,
        finished_quest_ids: Vec<i32>,
    },
}

struct Snapshot {
    uid: String,
    sdk: Option<String>,
    at: String,
    ids: BTreeSet<i32>,
}

fn snapshot(text: &str) -> Option<Snapshot> {
    // Stop at the last login even when its quest sync is missing or incomplete.
    let mut latest = None;
    for line in text.lines().rev() {
        if let Some(uid) = current_uid(line) {
            return parse_quests(uid, latest?);
        }
        // The launcher's FinishedQuests and FinishQuestIdSet are only resource subsets.
        if latest.is_none() && line.contains("[finishedQuests:") {
            latest = Some(line);
        }
    }
    None
}

fn parse_quests(uid: &str, line: &str) -> Option<Snapshot> {
    let (head, tail) = line.trim_end().split_once("[finishedQuests: ")?;
    let values: Vec<i32> = serde_json::from_str(tail.strip_suffix(']')?).ok()?;
    let ids: BTreeSet<_> = values.iter().copied().collect();
    if ids.is_empty() || ids.len() != values.len() || ids.first()? <= &0 {
        return None;
    }
    let time = head.strip_prefix('[')?.split_once(']')?.0;
    let at = NaiveDateTime::parse_from_str(time, "%Y.%m.%d-%H.%M.%S:%3f")
        .ok()?
        .and_local_timezone(Local)
        .single()?
        .to_rfc3339();
    let sdk = head
        .split_once("[sdkId: ")
        .and_then(|(_, v)| v.split_once(']'))
        .map(|(v, _)| v.to_owned());
    Some(Snapshot {
        uid: uid.to_owned(),
        sdk,
        at,
        ids,
    })
}

fn matches_cache(db: &Connection, data: &Snapshot) -> rusqlite::Result<bool> {
    let mut query = db.prepare("SELECT value FROM LocalStorage WHERE key = ?1")?;
    let mut get = |key: &str| {
        query
            .query_row([key], |row| row.get::<_, String>(0))
            .optional()
    };
    if get("RecentlyLoginUID")?.is_some_and(|v| v != data.uid) {
        return Ok(false);
    }
    // The map key is the SDK account, not the in-game UID. Never pick the first account.
    if let Some(raw) = get("UserFinishedQuests")? {
        let Some(sdk) = &data.sdk else {
            return Ok(false);
        };
        let Ok(map) = serde_json::from_str::<Value>(&raw) else {
            return Ok(false);
        };
        let Some(rows) = map["Content"].as_array() else {
            return Ok(false);
        };
        let ids = rows
            .iter()
            .find(|row| row[0].as_str() == Some(sdk))
            .and_then(|row| {
                serde_json::from_value::<BTreeSet<i32>>(row[1]["Content"].clone()).ok()
            });
        return Ok(ids.as_ref() == Some(&data.ids));
    }
    Ok(true)
}

pub fn read(root: &Path) -> LocalQuests {
    let Some(data) = log(root).ok().and_then(|log| snapshot(&log)) else {
        return LocalQuests::Unavailable;
    };
    let path = root.join("Client/Saved/LocalStorage/LocalStorage.db");
    if path.is_file() {
        let consistent = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)
            .and_then(|db| matches_cache(&db, &data));
        match consistent {
            Ok(true) => (),
            Ok(false) => return LocalQuests::Conflict,
            Err(_) => return LocalQuests::Unavailable,
        }
    }
    LocalQuests::Ready {
        uid: data.uid,
        captured_at: data.at,
        finished_quest_ids: data.ids.into_iter().collect(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const UID: &str = "[2027.01.01-01.46.13:904] 设置当前UID [uid: 123]";
    const LIST: &str = "[2027.01.01-01.46.17:165] [sdkId: 456][finishedQuests: [9,7]]";

    #[test]
    #[ignore = "requires local client data and a corresponding quest archive"]
    fn compare_local_archive() {
        let root = std::env::var("WWBOX_GAME_ROOT").unwrap();
        let archive = std::env::var("WWBOX_QUEST_ARCHIVE").unwrap();
        let LocalQuests::Ready {
            uid,
            finished_quest_ids,
            ..
        } = read(Path::new(&root))
        else {
            panic!("No matching local snapshot");
        };
        let expected = crate::read_json(Path::new(&archive)).unwrap();
        assert!(expected["uid"] == uid);
        let ids: BTreeSet<i32> =
            serde_json::from_value(expected["finishedQuestIds"].clone()).unwrap();
        assert_eq!(ids, finished_quest_ids.into_iter().collect());
        println!("Matched {} finished quests", ids.len());
    }

    #[test]
    fn login_markers_require_a_timestamp_and_a_numeric_uid() {
        assert_eq!(current_uid(UID), Some("123"));
        assert_eq!(
            current_uid("[2027-01-01 01:46:13.904] Set current UID: 456"),
            Some("456")
        );
        assert_eq!(current_uid("Set current UID: 456"), None);
        assert_eq!(
            current_uid("[2027.01.01-01.46.13:904] Current UID: 0"),
            None
        );
    }

    #[test]
    fn complete_session_only() {
        let text = format!("{UID}\n{LIST}\n[FinishQuestIdSet: [1]][FinishedQuests: [2]]");
        let data = snapshot(&text).unwrap();
        assert_eq!(data.uid, "123");
        assert_eq!(data.ids, BTreeSet::from([7, 9]));
        assert!(data.at.starts_with("2027-01-01T01:46:17.165"));
        assert!(snapshot(&format!("{text}\n{LIST}cut")).is_none());
        assert!(snapshot(&format!("{text}\n{}", UID.replace("123", "234"))).is_none());
        assert!(snapshot(&format!("{UID}\n[FinishedQuests: [2]]")).is_none());
        assert!(snapshot(&text.replace("9,7", "")).is_none());
        assert!(snapshot(&text.replace("9,7", "9,9")).is_none());
        assert!(snapshot(LIST).is_none());
    }

    #[test]
    fn only_use_tasks_after_the_last_login() {
        let first = format!("{UID}\n{LIST}");
        let login = "[2027.01.01-01.47.00:000] SetCurrentUID = 234";
        let second = "[2027.01.01-01.47.02:000] [sdkId: 567][finishedQuests: [3]]";
        let switched = format!("{first}\n{login}");
        assert!(snapshot(&switched).is_none());
        assert!(snapshot(&format!("{switched}\n{second}cut")).is_none());
        assert!(snapshot(&format!("{first}\n{UID}")).is_none());
        let latest = snapshot(&format!("{switched}\n{second}")).unwrap();
        assert_eq!(latest.uid, "234");
        assert_eq!(latest.sdk.as_deref(), Some("567"));
        assert_eq!(latest.ids, BTreeSet::from([3]));
        assert!(latest.at.starts_with("2027-01-01T01:47:02"));
        let synced = format!("{first}\n{}", LIST.replace("9,7", "9"));
        assert_eq!(snapshot(&synced).unwrap().ids, BTreeSet::from([9]));
        assert!(snapshot(&format!("{synced}\n[finishedQuests:")).is_none());
    }

    #[test]
    fn check_both_identifiers_and_all_ids() {
        let data = snapshot(&format!("{UID}\n{LIST}")).unwrap();
        let db = Connection::open_in_memory().unwrap();
        db.execute_batch(
            r#"CREATE TABLE LocalStorage(key TEXT,value TEXT);
        INSERT INTO LocalStorage VALUES('RecentlyLoginUID','123'),
        ('UserFinishedQuests','{"Content":[["123",{"Content":[8]}],["456",{"Content":[7,9]}]]}');"#,
        )
        .unwrap();
        assert!(matches_cache(&db, &data).unwrap());
        let no_sdk = snapshot(&format!("{UID}\n{}", LIST.replace("[sdkId: 456]", ""))).unwrap();
        assert!(!matches_cache(&db, &no_sdk).unwrap());
        let wrong = Snapshot {
            ids: BTreeSet::from([7, 8]),
            ..data
        };
        assert!(!matches_cache(&db, &wrong).unwrap());
        db.execute(
            "UPDATE LocalStorage SET value='234' WHERE key='RecentlyLoginUID'",
            [],
        )
        .unwrap();
        assert!(
            !matches_cache(
                &db,
                &Snapshot {
                    ids: BTreeSet::from([7, 9]),
                    ..wrong
                }
            )
            .unwrap()
        );
    }
}
