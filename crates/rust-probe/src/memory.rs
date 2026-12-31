use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
mod world_map;
use std::collections::{BTreeMap, BTreeSet, HashMap, HashSet};
use windows_sys::Win32::{
    Foundation::{CloseHandle, FILETIME, HANDLE},
    System::{
        Diagnostics::Debug::ReadProcessMemory,
        Threading::{
            GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ,
        },
    },
};
pub use world_map::{MapFrame, MapUiFrame};

#[derive(Debug)]
pub struct MemoryReadError(String);

impl std::fmt::Display for MemoryReadError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

#[derive(Debug)]
pub(crate) struct UnstableSnapshot(pub &'static str);

impl std::fmt::Display for UnstableSnapshot {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(self.0)
    }
}

pub struct Process {
    handle: HANDLE,
    owned: bool,
}
impl Process {
    pub fn open(pid: u32) -> Result<Self> {
        let handle =
            unsafe { OpenProcess(PROCESS_VM_READ | PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        ensure!(
            !handle.is_null(),
            "OpenProcess: {}",
            std::io::Error::last_os_error()
        );
        Ok(Self {
            handle,
            owned: true,
        })
    }
    pub fn borrowed(handle: HANDLE) -> Self {
        Self {
            handle,
            owned: false,
        }
    }
    pub fn started(&self) -> Result<String> {
        let mut created: FILETIME = unsafe { std::mem::zeroed() };
        let mut exit = created;
        let mut kernel = created;
        let mut user = created;
        ensure!(
            unsafe {
                GetProcessTimes(self.handle, &mut created, &mut exit, &mut kernel, &mut user)
            } != 0,
            "GetProcessTimes failed"
        );
        let ticks = ((created.dwHighDateTime as u64) << 32) | created.dwLowDateTime as u64;
        let millis = i64::try_from(ticks / 10000)? - 11644473600000;
        Ok(chrono::DateTime::from_timestamp_millis(millis)
            .context("invalid creation time")?
            .with_timezone(&chrono::Local)
            .format("%Y.%m.%d-%H.%M.%S:%3f")
            .to_string())
    }
    fn read(&self, address: u64, size: usize) -> Result<Vec<u8>> {
        ensure!(
            address > 0 && size > 0 && size <= 65536,
            MemoryReadError(format!(
                "invalid memory read (requested={size}, null address={})",
                address == 0
            ))
        );
        let mut bytes = vec![0; size];
        let mut count = 0;
        let ok = unsafe {
            ReadProcessMemory(
                self.handle,
                address as *const _,
                bytes.as_mut_ptr().cast(),
                size,
                &mut count,
            )
        };
        let failure = (ok == 0).then(std::io::Error::last_os_error);
        check_read(size, count, failure)?;
        Ok(bytes)
    }
}

fn check_read(requested: usize, actual: usize, failure: Option<std::io::Error>) -> Result<()> {
    if let Some(error) = failure {
        return Err(error).context(MemoryReadError(format!(
            "ReadProcessMemory failed (requested={requested}, actual={actual})"
        )));
    }
    ensure!(
        actual == requested,
        MemoryReadError(format!(
            "ReadProcessMemory byte count mismatch (requested={requested}, actual={actual})"
        ))
    );
    Ok(())
}

impl Drop for Process {
    fn drop(&mut self) {
        if self.owned {
            unsafe {
                CloseHandle(self.handle);
            }
        }
    }
}
#[derive(Clone, Debug)]
struct Field {
    is_static: bool,
    offset: u64,
    kind: u8,
    data: u64,
}
#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Achievement {
    id: i32,
    previous_id: i32,
    next_id: i32,
    current_progress: Option<i32>,
    max_progress: Option<i32>,
    has_get_reward: Option<bool>,
    finish_time_raw: Option<i32>,
}
#[derive(Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Group {
    id: i32,
    unlocked: bool,
}
#[derive(Serialize, Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub pid: u32,
    pub at: String,
    stage: String,
    structurally_validated: bool,
    count: usize,
    model_finish_count: i32,
    model_star_count: i32,
    achievements: Vec<Achievement>,
    group_states: Vec<Group>,
}
impl Snapshot {
    pub fn validate(&self) -> Result<()> {
        ensure!(
            self.structurally_validated
                && self.stage == "snapshot"
                && self.count == self.achievements.len(),
            "invalid snapshot"
        );
        ensure!(self.count > 0, UnstableSnapshot("no achievements"));
        ensure!(
            self.model_finish_count >= 0
                && self.model_finish_count as usize <= self.count
                && self.model_star_count >= 0,
            "invalid model totals (finished={}, total={}, stars={})",
            self.model_finish_count,
            self.count,
            self.model_star_count
        );
        let mut ids = HashSet::new();
        for a in &self.achievements {
            ensure!(a.id > 0, "invalid achievement ID {}", a.id);
            ensure!(ids.insert(a.id), "duplicate achievement ID {}", a.id);
            for (field, value) in [
                ("CurrentProgress", a.current_progress),
                ("MaxProgress", a.max_progress),
                ("FinishTime", a.finish_time_raw),
            ] {
                if let Some(value) = value {
                    ensure!(value >= 0, "achievement {}: invalid {field}={value}", a.id);
                }
            }
        }
        ids.clear();
        ensure!(
            !self.group_states.is_empty(),
            UnstableSnapshot("no valid groups")
        );
        for g in &self.group_states {
            ensure!(g.id > 0, "invalid group ID {}", g.id);
            ensure!(ids.insert(g.id), "duplicate group ID {}", g.id);
        }
        Ok(())
    }
    pub fn matches(&self, other: &Self) -> Result<()> {
        self.validate()?;
        other.validate()?;
        ensure!(
            self.pid == other.pid
                && self.model_finish_count == other.model_finish_count
                && self.model_star_count == other.model_star_count
                && self.achievements == other.achievements
                && self.group_states == other.group_states,
            UnstableSnapshot("achievement snapshots differ")
        );
        Ok(())
    }
    pub fn export(&self, uid: &str, fingerprint: &str) -> serde_json::Value {
        serde_json::json!({"schemaVersion":3,"kind":"account-progress","complete":true,"uid":uid,"capturedAt":self.at,"resourceFingerprint":fingerprint,"count":self.count,"completedCount":self.model_finish_count,"starCount":self.model_star_count,"groupStates":self.group_states,"achievements":self.achievements})
    }
    pub fn count(&self) -> usize {
        self.count
    }
}
pub struct Reader<'a> {
    read: Box<dyn Fn(u64, usize) -> Result<Vec<u8>> + 'a>,
    fields: HashMap<u64, HashMap<String, Field>>,
    names: HashMap<u64, String>,
    pub(crate) warnings: BTreeSet<String>,
    // Each snapshot gets its own recording for offline regression replay.
    pub reads: BTreeMap<String, Vec<u8>>,
}
impl<'a> Reader<'a> {
    pub fn new(process: &'a Process) -> Self {
        Self::with_reader(move |address, size| process.read(address, size))
    }
    pub fn with_reader(read: impl Fn(u64, usize) -> Result<Vec<u8>> + 'a) -> Self {
        Self {
            read: Box::new(read),
            fields: HashMap::new(),
            names: HashMap::new(),
            warnings: BTreeSet::new(),
            reads: BTreeMap::new(),
        }
    }
    fn bytes(&mut self, a: u64, n: usize) -> Result<Vec<u8>> {
        let b = (self.read)(a, n)?;
        self.reads.insert(format!("{a}:{n}"), b.clone());
        Ok(b)
    }
    fn pointer(&mut self, a: u64) -> Result<u64> {
        Ok(u64::from_le_bytes(self.bytes(a, 8)?.try_into().unwrap()))
    }
    fn integer(&mut self, a: u64) -> Result<i32> {
        Ok(i32::from_le_bytes(self.bytes(a, 4)?.try_into().unwrap()))
    }
    fn class(&mut self, a: u64) -> Result<u64> {
        let p = self.pointer(a)?;
        self.pointer(p)
    }
    fn name(&mut self, a: u64) -> Result<String> {
        let b = self.bytes(a, 128)?;
        let n = b
            .iter()
            .position(|&x| x == 0)
            .context("unterminated metadata name")?;
        // The field-name check terminates the metadata scan after the final field.
        Ok(String::from_utf8_lossy(&b[..n]).into_owned())
    }
    fn class_name(&mut self, c: u64) -> Result<String> {
        if let Some(n) = self.names.get(&c) {
            return Ok(n.clone());
        }
        let p = self.pointer(c + 72)?;
        let n = self.name(p)?;
        self.names.insert(c, n.clone());
        Ok(n)
    }
    fn fields(&mut self, c: u64) -> Result<HashMap<String, Field>> {
        if let Some(f) = self.fields.get(&c) {
            return Ok(f.clone());
        }
        let p = self.pointer(c + 160)?;
        let mut fields = HashMap::new();
        for i in 0..128 {
            let b = self.bytes(p + i * 32, 32)?;
            let value = |start| u64::from_le_bytes(b[start..start + 8].try_into().unwrap());
            if value(16) & !3 != c {
                break;
            }
            let name = self.name(value(8))?;
            let valid = name.bytes().enumerate().all(|(i, b)| {
                if i == 0 {
                    b.is_ascii_alphabetic() || b"_<".contains(&b)
                } else {
                    b.is_ascii_alphanumeric() || b"_<>`.$".contains(&b)
                }
            });
            if name.is_empty() || !valid {
                break;
            }
            let t = self.bytes(value(0), 16)?;
            let offset = i32::from_le_bytes(b[24..28].try_into().unwrap());
            let field = Field {
                is_static: t[8] & 0x10 != 0,
                offset: u64::try_from(offset).unwrap_or(0),
                kind: t[10],
                data: u64::from_le_bytes(t[..8].try_into().unwrap()),
            };
            ensure!(!fields.contains_key(&name), "duplicate field {name}");
            fields.insert(name, field);
        }
        self.fields.insert(c, fields.clone());
        Ok(fields)
    }
    fn required(&mut self, c: u64, keys: &[&str]) -> Result<HashMap<String, Field>> {
        let fields = self.fields(c)?;
        for &k in keys {
            let field = fields
                .get(k)
                .with_context(|| format!("missing field {k}"))?;
            ensure!(
                field.offset >= 16,
                "invalid offset {} for field {k}",
                field.offset
            );
        }
        Ok(fields)
    }
    fn achievement_value(
        &mut self,
        id: i32,
        address: u64,
        key: &str,
        field: Option<&Field>,
    ) -> Result<Option<i32>> {
        let Some(field) = field else {
            self.warnings
                .insert(format!("AchievementData: missing {key}; using null"));
            return Ok(None);
        };
        ensure!(
            field.offset >= 16,
            "invalid offset {} for field {key}",
            field.offset
        );
        ensure!(field.kind == 21, "expected nullable");
        let address = address + field.offset;
        let c = self.pointer(field.data + 32)?;
        ensure!(
            self.class_name(c)? == "Nullable`1",
            "invalid nullable class"
        );
        let f = self.required(c, &["hasValue", "value"])?;
        let flag = self.bytes(address + f["hasValue"].offset - 16, 1)?[0];
        if flag == 0 {
            return Ok(None);
        }
        if flag != 1 {
            self.warnings.insert(format!(
                "achievement {id}: invalid {key}.hasValue={flag}; using null"
            ));
            return Ok(None);
        }
        let a = address + f["value"].offset - 16;
        let value = match f["value"].kind {
            2 => i32::from(self.bytes(a, 1)?[0]),
            8 => self.integer(a)?,
            _ => anyhow::bail!("unsupported nullable type"),
        };
        let boolean = f["value"].kind == 2 || key == "HasGetRewardState";
        if value < 0 || (boolean && value > 1) {
            self.warnings.insert(format!(
                "achievement {id}: invalid {key}={value}; using null"
            ));
            return Ok(None);
        }
        Ok(Some(value))
    }
    fn entries(&mut self, dictionary: u64, maximum: i32) -> Result<Vec<(i32, u64)>> {
        self.dictionary(dictionary, maximum, 8, |reader, addr, key| {
            let address = reader.pointer(addr)?;
            ensure!(address != 0, "null dictionary entry for key {key}");
            Ok(address)
        })
    }
    pub(crate) fn finished_quests(&mut self, model: u64) -> Result<BTreeSet<i32>> {
        let class = self.class(model)?;
        ensure!(
            self.class_name(class)? == "QuestNewModel",
            "quest model moved"
        );
        let offset = self.required(class, &["FinishedQuests"])?["FinishedQuests"].offset;
        let dict = self.pointer(model + offset)?;
        let flags = self.dictionary(dict, 20000, 1, |reader, addr, key| {
            let flag = reader.bytes(addr, 1)?[0];
            ensure!(key > 0 && flag <= 1, "invalid quest flag");
            Ok(flag == 1)
        })?;
        ensure!(
            self.pointer(model + offset)? == dict,
            UnstableSnapshot("quest dictionary replaced")
        );
        let ids: BTreeSet<_> = flags
            .into_iter()
            .filter_map(|(id, done)| done.then_some(id))
            .collect();
        ensure!(!ids.is_empty(), "empty finished quest list");
        Ok(ids)
    }
    fn dictionary<T>(
        &mut self,
        dictionary: u64,
        maximum: i32,
        value_size: u64,
        mut decode: impl FnMut(&mut Self, u64, i32) -> Result<T>,
    ) -> Result<Vec<(i32, T)>> {
        let c = self.class(dictionary)?;
        let f = self.required(c, &["_count", "_freeCount", "_version", "_entries"])?;
        let count = self.integer(dictionary + f["_count"].offset)?;
        let free = self.integer(dictionary + f["_freeCount"].offset)?;
        let version = self.integer(dictionary + f["_version"].offset)?;
        ensure!(
            count >= 0 && count <= maximum && free >= 0 && free <= count,
            "invalid dictionary count (count={count}, free={free}, maximum={maximum})"
        );
        ensure!(count > 0, UnstableSnapshot("empty dictionary"));
        let array = self.pointer(dictionary + f["_entries"].offset)?;
        let c = self.class(array)?;
        let element = self.pointer(c)?;
        let ef = self.required(element, &["next", "key", "value"])?;
        let stride = self.integer(element + 28)? - 16;
        let length = self.pointer(array + 24)?;
        ensure!(
            (16..=128).contains(&stride) && length >= count as u64 && length <= 100000,
            "invalid dictionary layout (stride={stride}, length={length}, count={count})"
        );
        let mut out = Vec::new();
        let mut keys = HashSet::new();
        for (name, width) in [("key", 4), ("next", 4), ("value", value_size)] {
            let offset = ef[name].offset;
            ensure!(
                offset >= 16 && offset + width <= 16 + stride as u64,
                "invalid dictionary field {name}"
            );
        }
        for i in 0..count {
            let e = array + 32 + i as u64 * stride as u64;
            if self.integer(e + ef["next"].offset - 16)? < -1 {
                continue;
            }
            let key = self.integer(e + ef["key"].offset - 16)?;
            ensure!(keys.insert(key), "duplicate dictionary key {key}");
            out.push((key, decode(self, e + ef["value"].offset - 16, key)?));
        }
        ensure!(
            version == self.integer(dictionary + f["_version"].offset)?
                && array == self.pointer(dictionary + f["_entries"].offset)?,
            UnstableSnapshot("dictionary changed")
        );
        ensure!(
            out.len() == (count - free) as usize,
            UnstableSnapshot("dictionary count mismatch")
        );
        Ok(out)
    }
    pub fn map_scale(&mut self, model: &crate::nettrace::Object) -> Result<f32> {
        ensure!(
            model.type_name == crate::nettrace::WORLD_MAP,
            "Expected WorldMapModel"
        );
        let class = self.class(model.address)?;
        ensure!(
            self.class_name(class)? == "WorldMapModel",
            "WorldMapModel changed"
        );
        let fields = self.required(class, &["MapScale"])?;
        let field = &fields["MapScale"];
        ensure!(
            !field.is_static && field.kind == 12 && field.offset + 4 <= model.size,
            "Invalid MapScale metadata"
        );
        let value = f32::from_le_bytes(
            self.bytes(model.address + field.offset, 4)?
                .try_into()
                .unwrap(),
        );
        ensure!(value.is_finite(), "Non-finite MapScale");
        Ok(value)
    }
    fn achievement(&mut self, id: i32, address: u64) -> Result<Achievement> {
        let c = self.class(address)?;
        ensure!(
            self.class_name(c)? == "AchievementData",
            "expected AchievementData for key {id}"
        );
        let f = self.required(c, &["Id", "LastAchievementId", "NextAchievementId"])?;
        let actual = self.integer(address + f["Id"].offset)?;
        ensure!(
            actual == id,
            "achievement key {id} does not match ID {actual}"
        );
        // An incomplete field table must not turn every progress or completion signal into null.
        ensure!(
            f.contains_key("CurrentProgress") || f.contains_key("MaxProgress"),
            "missing both CurrentProgress and MaxProgress"
        );
        ensure!(
            f.contains_key("HasGetRewardState") || f.contains_key("FinishTime"),
            "missing both HasGetRewardState and FinishTime"
        );
        let previous_id = self.integer(address + f["LastAchievementId"].offset)?;
        let next_id = self.integer(address + f["NextAchievementId"].offset)?;
        let mut nullable = |key: &str| {
            self.achievement_value(id, address, key, f.get(key))
                .with_context(|| format!("achievement {id}: {key}"))
        };
        Ok(Achievement {
            id,
            previous_id,
            next_id,
            current_progress: nullable("CurrentProgress")?,
            max_progress: nullable("MaxProgress")?,
            has_get_reward: nullable("HasGetRewardState")?.map(|v| v != 0),
            finish_time_raw: nullable("FinishTime")?,
        })
    }

    fn group(&mut self, id: i32, address: u64) -> Result<Option<Group>> {
        let c = self.class(address)?;
        ensure!(
            self.class_name(c)? == "AchievementGroupData",
            "expected AchievementGroupData for key {id}"
        );
        let f = self.required(c, &["Id", "IfUnLock"])?;
        let actual = self.integer(address + f["Id"].offset)?;
        ensure!(actual == id, "group key {id} does not match ID {actual}");
        ensure!(id > 0, "invalid group ID {id}");
        let unlocked = self.bytes(address + f["IfUnLock"].offset, 1)?[0];
        if unlocked > 1 {
            self.warnings.insert(format!(
                "group {id}: invalid IfUnLock={unlocked}; skipping group state"
            ));
            return Ok(None);
        }
        Ok(Some(Group {
            id,
            unlocked: unlocked == 1,
        }))
    }

    pub fn snapshot(&mut self, pid: u32, model: u64) -> Result<Snapshot> {
        let c = self.class(model)?;
        ensure!(
            self.class_name(c)? == "AchievementModel",
            UnstableSnapshot("model moved; recapture required")
        );
        let mf = self.required(
            c,
            &[
                "AchievementMap",
                "AllAchievementGroupMap",
                "AchieveFinishCount",
                "AchieveStarCount",
            ],
        )?;
        let map = self.pointer(model + mf["AchievementMap"].offset)?;
        let c = self.class(map)?;
        let version_addr = map + self.required(c, &["_version"])?["_version"].offset;
        let version = self.integer(version_addr)?;
        let mut achievements = Vec::new();
        for (id, address) in self.entries(map, 20_000).context("AchievementMap")? {
            achievements.push(self.achievement(id, address)?);
        }
        ensure!(
            map == self.pointer(model + mf["AchievementMap"].offset)?
                && version == self.integer(version_addr)?,
            UnstableSnapshot("achievement map changed")
        );
        let map = self.pointer(model + mf["AllAchievementGroupMap"].offset)?;
        let c = self.class(map)?;
        let version_addr = map + self.required(c, &["_version"])?["_version"].offset;
        let version = self.integer(version_addr)?;
        let mut groups = Vec::new();
        for (id, address) in self.entries(map, 2_000).context("AllAchievementGroupMap")? {
            if let Some(group) = self.group(id, address)? {
                groups.push(group);
            }
        }
        ensure!(
            map == self.pointer(model + mf["AllAchievementGroupMap"].offset)?
                && version == self.integer(version_addr)?,
            UnstableSnapshot("group map changed")
        );
        achievements.sort_by_key(|a| a.id);
        groups.sort_by_key(|g| g.id);
        let snapshot = Snapshot {
            pid,
            at: chrono::Utc::now().to_rfc3339(),
            stage: "snapshot".into(),
            structurally_validated: true,
            count: achievements.len(),
            model_finish_count: self.integer(model + mf["AchieveFinishCount"].offset)?,
            model_star_count: self.integer(model + mf["AchieveStarCount"].offset)?,
            achievements,
            group_states: groups,
        };
        snapshot.validate()?;
        Ok(snapshot)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn fields(items: &[(&str, u64, u8)]) -> HashMap<String, Field> {
        items
            .iter()
            .map(|&(key, offset, kind)| {
                (
                    key.to_owned(),
                    Field {
                        is_static: false,
                        offset,
                        kind,
                        data: 0,
                    },
                )
            })
            .collect()
    }

    fn recorded(values: &[(u64, i64)]) -> Reader<'_> {
        Reader::with_reader(move |address, size| {
            let (_, value) = values
                .iter()
                .find(|(key, _)| *key == address)
                .with_context(|| format!("unexpected read at {address}"))?;
            Ok(value.to_le_bytes()[..size].to_vec())
        })
    }

    #[test]
    fn invalid_values_become_null_without_losing_the_achievement() {
        let mut reader = recorded(&[
            (100, 200),
            (200, 300),
            (116, 42),
            (120, -1),
            (124, -1),
            (32, 400),
            (128, 1),
            (132, -7),
            (136, 1),
            (140, 12),
            (144, 3),
        ]);
        reader.names.insert(300, "AchievementData".into());
        reader.names.insert(400, "Nullable`1".into());
        reader.fields.insert(
            300,
            fields(&[
                ("Id", 16, 8),
                ("LastAchievementId", 20, 8),
                ("NextAchievementId", 24, 8),
                ("CurrentProgress", 28, 21),
                ("MaxProgress", 36, 21),
                ("HasGetRewardState", 44, 21),
            ]),
        );
        reader
            .fields
            .insert(400, fields(&[("hasValue", 16, 2), ("value", 20, 8)]));
        let achievement = reader.achievement(42, 100).unwrap();
        assert_eq!(achievement.id, 42);
        assert_eq!(achievement.current_progress, None);
        assert_eq!(achievement.max_progress, Some(12));
        assert_eq!(achievement.has_get_reward, None);
        assert_eq!(achievement.finish_time_raw, None);
        assert!(
            reader
                .warnings
                .contains("achievement 42: invalid CurrentProgress=-7; using null")
        );
        assert!(
            reader
                .warnings
                .contains("achievement 42: invalid HasGetRewardState.hasValue=3; using null")
        );
        assert!(
            reader
                .warnings
                .contains("AchievementData: missing FinishTime; using null")
        );
        let mut snapshot: Snapshot = serde_json::from_value(fixture()).unwrap();
        snapshot.achievements[0] = achievement;
        snapshot.validate().unwrap();
        let data = snapshot.export("123", "test");
        assert_eq!(data["count"], 2);
        assert_eq!(data["achievements"][0]["currentProgress"], json!(null));
        assert_eq!(data["achievements"][0]["maxProgress"], 12);

        assert!(reader.achievement(99, 100).is_err());
        reader
            .fields
            .get_mut(&300)
            .unwrap()
            .remove("HasGetRewardState");
        assert!(reader.achievement(42, 100).is_err());
        reader.fields.get_mut(&300).unwrap().remove("Id");
        assert_eq!(
            reader.achievement(42, 100).unwrap_err().to_string(),
            "missing field Id"
        );
    }

    #[test]
    fn nullable_recovery_preserves_real_nulls_and_propagates_read_and_layout_errors() {
        let mut reader = recorded(&[(32, 400), (116, 1), (117, 2), (216, 0)]);
        reader.names.insert(400, "Nullable`1".into());
        reader
            .fields
            .insert(400, fields(&[("hasValue", 16, 2), ("value", 17, 2)]));
        let mut field = Field {
            is_static: false,
            offset: 16,
            kind: 21,
            data: 0,
        };
        let key = "HasGetRewardState";
        assert_eq!(
            reader.achievement_value(1, 200, key, Some(&field)).unwrap(),
            None
        );
        assert!(reader.warnings.is_empty());
        assert_eq!(
            reader.achievement_value(1, 100, key, Some(&field)).unwrap(),
            None
        );
        assert!(
            reader
                .warnings
                .contains("achievement 1: invalid HasGetRewardState=2; using null")
        );
        assert!(reader.achievement_value(1, 300, key, Some(&field)).is_err());
        field.kind = 8;
        assert!(reader.achievement_value(1, 100, key, Some(&field)).is_err());
        assert_eq!(reader.warnings.len(), 1);
    }

    #[test]
    fn skips_only_bad_group_flags_and_retries_empty_collections() {
        let mut reader = recorded(&[(100, 200), (200, 300), (116, 7), (120, 3)]);
        reader.names.insert(300, "AchievementGroupData".into());
        reader
            .fields
            .insert(300, fields(&[("Id", 16, 8), ("IfUnLock", 20, 2)]));
        assert_eq!(reader.group(7, 100).unwrap(), None);
        assert!(
            reader
                .warnings
                .contains("group 7: invalid IfUnLock=3; skipping group state")
        );
        assert!(reader.group(8, 100).is_err());
        let mut snapshot: Snapshot = serde_json::from_value(fixture()).unwrap();
        snapshot.group_states.clear();
        assert!(snapshot.validate().unwrap_err().is::<UnstableSnapshot>());
        snapshot.achievements.clear();
        snapshot.count = 0;
        assert_eq!(
            snapshot.validate().unwrap_err().to_string(),
            "no achievements"
        );
    }

    #[test]
    fn only_consistent_empty_dictionary_counts_are_retryable() {
        for (count, free, retry) in [(0, 0, true), (-1, 0, false), (0, 1, false), (101, 0, false)] {
            let values = [(100, 200), (200, 300), (116, count), (120, free), (124, 1)];
            let mut reader = recorded(&values);
            reader.fields.insert(
                300,
                fields(&[
                    ("_count", 16, 8),
                    ("_freeCount", 20, 8),
                    ("_version", 24, 8),
                    ("_entries", 32, 21),
                ]),
            );
            let error = reader.entries(100, 100).unwrap_err();
            assert_eq!(error.is::<UnstableSnapshot>(), retry);
            if !retry {
                assert!(error.to_string().contains("invalid dictionary count"));
            }
        }
    }

    #[test]
    fn read_failures_and_short_reads_are_distinct() {
        let denied = check_read(8, 0, Some(std::io::Error::from_raw_os_error(5))).unwrap_err();
        assert!(denied.is::<MemoryReadError>());
        assert!(
            denied
                .to_string()
                .contains("failed (requested=8, actual=0)")
        );
        assert!(format!("{denied:#}").contains("os error 5"));
        assert_eq!(
            denied
                .downcast_ref::<std::io::Error>()
                .unwrap()
                .raw_os_error(),
            Some(5)
        );
        let short = check_read(8, 4, None).unwrap_err();
        assert!(short.is::<MemoryReadError>());
        assert!(!short.is::<std::io::Error>());
        assert_eq!(
            short.to_string(),
            "ReadProcessMemory byte count mismatch (requested=8, actual=4)"
        );
        check_read(8, 8, None).unwrap();
    }
    fn fixture() -> serde_json::Value {
        json!({"pid":1,"at":"2020-01-01T00:00:00Z","stage":"snapshot","structurallyValidated":true,"count":2,"modelFinishCount":1,"modelStarCount":10,
        "achievements":[{"id":201196,"previousId":-1,"nextId":-1,"currentProgress":1,"maxProgress":1,"hasGetReward":true,"finishTimeRaw":1},
        {"id":999999,"previousId":-1,"nextId":-1,"currentProgress":0,"maxProgress":1,"hasGetReward":false,"finishTimeRaw":null}],
        "groupStates":[{"id":1,"unlocked":true}]})
    }
    #[test]
    fn validation_identifies_the_invalid_achievement_field() {
        let mut snapshot: Snapshot = serde_json::from_value(fixture()).unwrap();
        snapshot.achievements[0].current_progress = Some(-1);
        let error = snapshot.validate().unwrap_err();
        assert!(!error.is::<MemoryReadError>());
        assert_eq!(
            error.to_string(),
            "achievement 201196: invalid CurrentProgress=-1"
        );
    }

    #[test]
    fn snapshot_validation_and_export_preserve_unknown_ids() {
        let first: Snapshot = serde_json::from_value(fixture()).unwrap();
        let second: Snapshot = serde_json::from_value(fixture()).unwrap();
        first.matches(&second).unwrap();
        let exported = first.export("10001", "fixture");
        assert_eq!(exported["count"], 2);
        assert_eq!(exported["completedCount"], 1);
        assert_eq!(exported["starCount"], 10);
        assert_eq!(exported["achievements"][1]["id"], 999999);
        assert!(exported.get("categories").is_none());
        assert!(exported["achievements"][0].get("texts").is_none());
        let roundtrip: serde_json::Value =
            serde_json::from_slice(&serde_json::to_vec(&exported).unwrap()).unwrap();
        assert_eq!(roundtrip, exported);
        for variant in 0..5 {
            let mut value = fixture();
            match variant {
                0 => value["modelStarCount"] = json!(11),
                1 => value["achievements"][1] = value["achievements"][0].clone(),
                2 => value["groupStates"][0]["unlocked"] = json!(false),
                3 => value["pid"] = json!(2),
                _ => value["count"] = json!(3),
            }
            let changed: Snapshot = serde_json::from_value(value).unwrap();
            let error = first.matches(&changed).unwrap_err();
            assert_eq!(error.is::<UnstableSnapshot>(), matches!(variant, 0 | 2 | 3));
        }
    }
    #[test]
    fn map_scale_reads_fresh_values_and_rejects_a_replaced_object() {
        let model = crate::nettrace::Object {
            type_name: crate::nettrace::WORLD_MAP.into(),
            address: 100,
            size: 48,
            type_id: 2,
        };
        let scale = std::cell::Cell::new(1.0f32);
        let class = std::cell::Cell::new(300u64);
        let mut reader = Reader::with_reader(|address, size| match (address, size) {
            (100, 8) => Ok(200u64.to_le_bytes().to_vec()),
            (200, 8) => Ok(class.get().to_le_bytes().to_vec()),
            (124, 4) => Ok(scale.get().to_le_bytes().to_vec()),
            _ => anyhow::bail!("unexpected read"),
        });
        reader.names.insert(300, "WorldMapModel".into());
        reader.names.insert(400, "Other".into());
        reader.fields.insert(
            300,
            HashMap::from([(
                "MapScale".into(),
                Field {
                    is_static: false,
                    offset: 24,
                    kind: 12,
                    data: 0,
                },
            )]),
        );
        for value in [1.0, 1.25, 1.25, 0.75] {
            scale.set(value);
            assert_eq!(reader.map_scale(&model).unwrap(), value);
        }
        scale.set(f32::NAN);
        assert!(reader.map_scale(&model).is_err());
        class.set(400);
        assert!(
            reader
                .map_scale(&model)
                .unwrap_err()
                .to_string()
                .contains("changed")
        );
    }
    #[test]
    fn metadata_cache_is_per_reader_and_missing_fields_fail() {
        let reads = std::cell::Cell::new(0);
        let read = |address, size| -> Result<Vec<u8>> {
            reads.set(reads.get() + 1);
            match (address, size) {
                (1072, 8) => Ok(2000u64.to_le_bytes().to_vec()),
                (2000, 128) => {
                    let mut bytes = vec![0; 128];
                    bytes[..15].copy_from_slice(b"AchievementData");
                    Ok(bytes)
                }
                _ => anyhow::bail!("unexpected read"),
            }
        };
        let mut reader = Reader::with_reader(read);
        for _ in 0..1408 {
            assert_eq!(reader.class_name(1000).unwrap(), "AchievementData");
        }
        assert_eq!(reads.get(), 2);
        Reader::with_reader(read).class_name(1000).unwrap();
        assert_eq!(reads.get(), 4);
        reader.fields.insert(1000, HashMap::new());
        let error = reader.required(1000, &["AchievementMap"]).unwrap_err();
        assert!(!error.is::<MemoryReadError>());
        assert_eq!(error.to_string(), "missing field AchievementMap");
    }
}
