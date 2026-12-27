use anyhow::{Context, Result, ensure};
use serde::{Deserialize, Serialize};
mod world_map;
use std::collections::{BTreeMap, HashMap, HashSet};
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
            "invalid memory read"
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
        anyhow::bail!("ReadProcessMemory failed (requested={requested}, actual={actual}): {error}");
    }
    ensure!(
        actual == requested,
        "ReadProcessMemory byte count mismatch (requested={requested}, actual={actual})"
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
                && self.count > 0
                && self.count == self.achievements.len(),
            "invalid snapshot"
        );
        ensure!(
            self.model_finish_count >= 0
                && self.model_finish_count as usize <= self.count
                && self.model_star_count >= 0,
            "invalid model totals"
        );
        let mut ids = HashSet::new();
        for a in &self.achievements {
            ensure!(
                a.id > 0
                    && ids.insert(a.id)
                    && [a.current_progress, a.max_progress, a.finish_time_raw]
                        .iter()
                        .all(|x| x.is_none_or(|v| v >= 0)),
                "invalid achievement"
            );
        }
        ids.clear();
        ensure!(!self.group_states.is_empty(), "no groups");
        for g in &self.group_states {
            ensure!(g.id > 0 && ids.insert(g.id), "invalid group");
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
            "account changed between snapshots"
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
            ensure!(fields.insert(name, field).is_none(), "duplicate field");
        }
        self.fields.insert(c, fields.clone());
        Ok(fields)
    }
    fn required(&mut self, c: u64, keys: &[&str]) -> Result<HashMap<String, Field>> {
        let fields = self.fields(c)?;
        for &k in keys {
            ensure!(
                fields.get(k).is_some_and(|f| f.offset >= 16),
                "missing/invalid field {k}"
            );
        }
        Ok(fields)
    }
    fn nullable(&mut self, address: u64, field: &Field) -> Result<Option<i32>> {
        ensure!(field.kind == 21, "expected nullable");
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
        ensure!(flag == 1, "invalid nullable flag");
        let a = address + f["value"].offset - 16;
        let value = match f["value"].kind {
            2 => {
                let v = self.bytes(a, 1)?[0];
                ensure!(v <= 1, "invalid boolean");
                v as i32
            }
            8 => self.integer(a)?,
            _ => anyhow::bail!("unsupported nullable type"),
        };
        Ok(Some(value))
    }
    fn entries(&mut self, dictionary: u64, maximum: i32) -> Result<Vec<(i32, u64)>> {
        let c = self.class(dictionary)?;
        let f = self.required(c, &["_count", "_freeCount", "_version", "_entries"])?;
        let count = self.integer(dictionary + f["_count"].offset)?;
        let free = self.integer(dictionary + f["_freeCount"].offset)?;
        let version = self.integer(dictionary + f["_version"].offset)?;
        ensure!(
            count >= 1 && count <= maximum && free >= 0 && free <= count,
            "invalid dictionary count"
        );
        let array = self.pointer(dictionary + f["_entries"].offset)?;
        let c = self.class(array)?;
        let element = self.pointer(c)?;
        let ef = self.required(element, &["next", "key", "value"])?;
        let stride = self.integer(element + 28)? - 16;
        let length = self.pointer(array + 24)?;
        ensure!(
            (16..=128).contains(&stride) && length >= count as u64 && length <= 100000,
            "invalid dictionary layout"
        );
        let mut out = Vec::new();
        let mut keys = HashSet::new();
        for i in 0..count {
            let e = array + 32 + i as u64 * stride as u64;
            if self.integer(e + ef["next"].offset - 16)? < -1 {
                continue;
            }
            let key = self.integer(e + ef["key"].offset - 16)?;
            let address = self.pointer(e + ef["value"].offset - 16)?;
            ensure!(
                keys.insert(key) && address != 0,
                "duplicate/null dictionary entry"
            );
            out.push((key, address));
        }
        ensure!(
            version == self.integer(dictionary + f["_version"].offset)?
                && array == self.pointer(dictionary + f["_entries"].offset)?,
            "dictionary changed"
        );
        ensure!(
            out.len() == (count - free) as usize,
            "dictionary count mismatch"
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
    pub fn snapshot(&mut self, pid: u32, model: u64) -> Result<Snapshot> {
        let c = self.class(model)?;
        ensure!(
            self.class_name(c)? == "AchievementModel",
            "model moved; recapture required"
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
        for (id, address) in self.entries(map, 10000)? {
            let c = self.class(address)?;
            ensure!(
                self.class_name(c)? == "AchievementData",
                "wrong achievement type"
            );
            let f = self.required(
                c,
                &[
                    "Id",
                    "LastAchievementId",
                    "NextAchievementId",
                    "CurrentProgress",
                    "MaxProgress",
                    "HasGetRewardState",
                    "FinishTime",
                ],
            )?;
            ensure!(
                self.integer(address + f["Id"].offset)? == id,
                "achievement key mismatch"
            );
            achievements.push(Achievement {
                id,
                previous_id: self.integer(address + f["LastAchievementId"].offset)?,
                next_id: self.integer(address + f["NextAchievementId"].offset)?,
                current_progress: self
                    .nullable(address + f["CurrentProgress"].offset, &f["CurrentProgress"])?,
                max_progress: self
                    .nullable(address + f["MaxProgress"].offset, &f["MaxProgress"])?,
                has_get_reward: self
                    .nullable(
                        address + f["HasGetRewardState"].offset,
                        &f["HasGetRewardState"],
                    )?
                    .map(|v| v != 0),
                finish_time_raw: self
                    .nullable(address + f["FinishTime"].offset, &f["FinishTime"])?,
            });
        }
        ensure!(
            map == self.pointer(model + mf["AchievementMap"].offset)?
                && version == self.integer(version_addr)?,
            "achievement map changed"
        );
        let map = self.pointer(model + mf["AllAchievementGroupMap"].offset)?;
        let c = self.class(map)?;
        let version_addr = map + self.required(c, &["_version"])?["_version"].offset;
        let version = self.integer(version_addr)?;
        let mut groups = Vec::new();
        for (id, address) in self.entries(map, 1000)? {
            let c = self.class(address)?;
            ensure!(
                self.class_name(c)? == "AchievementGroupData",
                "wrong group type"
            );
            let f = self.required(c, &["Id", "IfUnLock"])?;
            ensure!(
                self.integer(address + f["Id"].offset)? == id,
                "group key mismatch"
            );
            let unlocked = self.bytes(address + f["IfUnLock"].offset, 1)?[0];
            ensure!(unlocked <= 1, "invalid group state");
            groups.push(Group {
                id,
                unlocked: unlocked == 1,
            });
        }
        ensure!(
            map == self.pointer(model + mf["AllAchievementGroupMap"].offset)?
                && version == self.integer(version_addr)?,
            "group map changed"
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

    #[test]
    fn read_failures_and_short_reads_are_distinct() {
        let denied = check_read(8, 0, Some(std::io::Error::from_raw_os_error(5)))
            .unwrap_err()
            .to_string();
        assert!(denied.contains("failed (requested=8, actual=0)"));
        assert!(denied.contains("os error 5"));
        assert_eq!(
            check_read(8, 4, None).unwrap_err().to_string(),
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
            assert!(first.matches(&changed).is_err());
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
        assert!(
            reader
                .required(1000, &["AchievementMap"])
                .unwrap_err()
                .to_string()
                .contains("AchievementMap")
        );
    }
}
