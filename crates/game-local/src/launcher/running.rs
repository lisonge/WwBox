use super::{GAME_EXE, is_shipping_exe};
use std::io;
use std::os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle};
use windows_sys::Win32::{
    Foundation::{ERROR_NO_MORE_FILES, INVALID_HANDLE_VALUE},
    System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, PROCESSENTRY32W, Process32FirstW, Process32NextW,
        TH32CS_SNAPPROCESS,
    },
};

fn is_game(name: &str) -> bool {
    name.eq_ignore_ascii_case(GAME_EXE) || is_shipping_exe(name)
}

pub fn game_running() -> io::Result<bool> {
    any_process(is_game)
}

fn any_process(matches: impl Fn(&str) -> bool) -> io::Result<bool> {
    // The snapshot owns no handles to the listed processes.
    let raw = unsafe { CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) };
    if raw == INVALID_HANDLE_VALUE {
        return Err(io::Error::last_os_error());
    }
    let snapshot = unsafe { OwnedHandle::from_raw_handle(raw) };
    let mut entry: PROCESSENTRY32W = unsafe { std::mem::zeroed() };
    entry.dwSize = size_of::<PROCESSENTRY32W>() as u32;
    let mut found = unsafe { Process32FirstW(snapshot.as_raw_handle(), &mut entry) };
    while found != 0 {
        let name = entry.szExeFile.split(|&c| c == 0).next().unwrap();
        if matches(&String::from_utf16_lossy(name)) {
            return Ok(true);
        }
        found = unsafe { Process32NextW(snapshot.as_raw_handle(), &mut entry) };
    }
    let error = io::Error::last_os_error();
    if error.raw_os_error() == Some(ERROR_NO_MORE_FILES as i32) {
        Ok(false)
    } else {
        Err(error)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_game_executables_block_capture() {
        assert!(is_game("WUTHERING WAVES.EXE"));
        assert!(is_game("Client-Win64-Shipping.exe"));
        for name in [
            "launcher.exe",
            "launcher_main.exe",
            "KRLauncher.exe",
            "WeGame.exe",
        ] {
            assert!(!is_game(name));
        }
    }

    #[test]
    fn snapshot_finds_this_process_and_can_reach_the_end() {
        let exe = std::env::current_exe().unwrap();
        assert!(any_process(|name| exe.file_name().unwrap() == name).unwrap());
        assert!(!any_process(|_| false).unwrap());
    }
}
