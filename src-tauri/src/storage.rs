mod achievements;
#[cfg(test)]
pub mod legacy_capture;
mod quests;
mod settings;

pub use achievements::{archives, delete_archive, history, write_archive};
pub use quests::{delete_quest_archive, quest_archives, save_finished_quests, write_quest_archive};
pub use settings::{Settings, saved_language, settings};

use anyhow::{Context, Result, ensure};
use serde_json::Value;
use std::{
    fs,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
};
use windows_sys::Win32::{
    Foundation::{CloseHandle, HANDLE},
    Storage::FileSystem::{MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH, MoveFileExW},
    System::Threading::{CreateMutexW, INFINITE, ReleaseMutex, WaitForSingleObject},
};

pub fn data_dir() -> Result<PathBuf> {
    // Used only by debug smoke tests, never by the distributed executable.
    if cfg!(debug_assertions)
        && let Some(path) = std::env::var_os("WUWA_TAURI_DATA_DIR")
    {
        return Ok(path.into());
    }
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA").context("LOCALAPPDATA")?);
    Ok(local.join(if cfg!(debug_assertions) {
        "WwBoxData-dev"
    } else {
        "WwBoxData"
    }))
}

pub fn window_state_path(data: &Path, legacy: Option<&Path>) -> Result<PathBuf> {
    fs::create_dir_all(data)?;
    let destination = data.join(".window-state.json");
    if !destination.exists()
        && let Some(source) = legacy.filter(|path| path.is_file())
    {
        fs::copy(source, &destination).context("migrate window state")?;
    }
    Ok(destination)
}

pub fn read(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
pub fn write(path: &Path, value: &Value) -> Result<()> {
    fs::create_dir_all(path.parent().context("parent directory")?)?;
    let temp = path.with_extension(format!("{}.tmp", uuid::Uuid::new_v4()));
    fs::write(&temp, serde_json::to_vec_pretty(value)?)?;
    let wide = |p: &Path| {
        p.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let ok = unsafe {
        MoveFileExW(
            wide(&temp).as_ptr(),
            wide(path).as_ptr(),
            MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH,
        )
    };
    if ok == 0 {
        let error = std::io::Error::last_os_error();
        let _ = fs::remove_file(temp);
        return Err(error.into());
    }
    Ok(())
}
struct AccountsLock(HANDLE);
impl AccountsLock {
    fn new() -> Result<Self> {
        let name: Vec<u16> = "WwBox.Accounts\0".encode_utf16().collect();
        let handle = unsafe { CreateMutexW(std::ptr::null(), 0, name.as_ptr()) };
        ensure!(
            !handle.is_null(),
            "account mutex: {}",
            std::io::Error::last_os_error()
        );
        let lock = Self(handle);
        let status = unsafe { WaitForSingleObject(handle, INFINITE) };
        ensure!(status == 0 || status == 0x80, "account mutex wait failed");
        Ok(lock)
    }
}
impl Drop for AccountsLock {
    fn drop(&mut self) {
        unsafe {
            ReleaseMutex(self.0);
            CloseHandle(self.0);
        }
    }
}
fn valid_uid(uid: &str) -> bool {
    !uid.is_empty() && !uid.starts_with('0') && uid.bytes().all(|b| b.is_ascii_digit())
}

fn archive_path(folder: &Path, key: &str) -> Result<PathBuf> {
    let name = if key == "default" {
        "default"
    } else {
        let uid = key.strip_prefix("uid:").context("invalid archive key")?;
        ensure!(valid_uid(uid), "invalid archive UID");
        uid
    };
    Ok(folder.join(format!("{name}.json")))
}

fn delete_archive_file(folder: &Path, key: &str) -> Result<()> {
    let _lock = AccountsLock::new()?;
    let path = archive_path(folder, key)?;
    if path.try_exists()? {
        fs::remove_file(path)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn window_state_isolated_and_legacy_only_imported_when_requested() {
        let root = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(&root).unwrap();
        let legacy = root.join("legacy.json");
        fs::write(&legacy, "old").unwrap();
        let release = window_state_path(&root.join("WwBoxData"), Some(&legacy)).unwrap();
        let debug = window_state_path(&root.join("WwBoxData-dev"), None).unwrap();
        assert_eq!(fs::read_to_string(&release).unwrap(), "old");
        assert!(!debug.exists());
        fs::write(&release, "new").unwrap();
        window_state_path(&root.join("WwBoxData"), Some(&legacy)).unwrap();
        assert_eq!(fs::read_to_string(&release).unwrap(), "new");
        fs::remove_dir_all(root).unwrap();
    }
}
