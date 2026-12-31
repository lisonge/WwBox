use super::{GAME_EXE, LAUNCHERS, launcher_game};
use std::{ffi::OsString, os::windows::ffi::OsStringExt, path::PathBuf};
use windows_sys::Win32::{
    Foundation::CloseHandle,
    System::Threading::{
        OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    },
};
use wuwa_protocol::CaptureProgram;

fn process_path(pid: u32) -> Option<PathBuf> {
    let mut buffer = vec![0u16; 32768];
    let mut len = buffer.len() as u32;
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if process.is_null() {
            return None;
        }
        let ok = QueryFullProcessImageNameW(process, 0, buffer.as_mut_ptr(), &mut len);
        CloseHandle(process);
        (ok != 0).then(|| PathBuf::from(OsString::from_wide(&buffer[..len as usize])))
    }
}

#[derive(Default, serde::Serialize)]
pub struct Running {
    pub game: bool,
    pub launcher: bool,
    pub wegame: bool,
}

impl Running {
    fn check(&mut self, name: &str, path: impl FnOnce() -> Option<PathBuf>) {
        if name.eq_ignore_ascii_case(GAME_EXE)
            || name.eq_ignore_ascii_case("Client-Win64-Shipping.exe")
        {
            self.game = true;
        } else if name.eq_ignore_ascii_case("WeGame.exe") {
            self.wegame = true;
        } else if !self.launcher && LAUNCHERS.iter().any(|exe| name.eq_ignore_ascii_case(exe)) {
            // Other applications also use launcher.exe. Check the Kuro installation first.
            self.launcher = name.eq_ignore_ascii_case("KRLauncher.exe")
                || path().is_some_and(|exe| {
                    exe.parent().is_some_and(|dir| {
                        dir.join("Assets/KRApp.conf").is_file()
                            || dir.join("kr_game_cache").is_dir()
                            || launcher_game(dir).is_some()
                    })
                });
        }
    }

    pub fn blockers(&self, wegame: bool) -> Vec<CaptureProgram> {
        [
            self.game.then_some(CaptureProgram::Game),
            self.launcher.then_some(CaptureProgram::Launcher),
            (wegame && self.wegame).then_some(CaptureProgram::WeGame),
        ]
        .into_iter()
        .flatten()
        .collect()
    }
}

pub fn running_programs() -> anyhow::Result<Running> {
    let mut running = Running::default();
    wuwa_rust_probe::game::for_each_process(|pid, name| {
        running.check(name, || process_path(pid));
    })?;
    Ok(running)
}

#[cfg(test)]
mod tests {
    use super::*;
    use CaptureProgram::*;
    use std::fs;

    #[test]
    fn process_snapshot_resolves_the_current_executable() {
        let mut path = None;
        wuwa_rust_probe::game::for_each_process(|pid, name| {
            if pid == std::process::id() {
                path = process_path(pid);
                assert_eq!(
                    path.as_deref().and_then(|p| p.file_name()),
                    Some(name.as_ref())
                );
            }
        })
        .unwrap();
        assert_eq!(
            fs::canonicalize(path.unwrap()).unwrap(),
            fs::canonicalize(std::env::current_exe().unwrap()).unwrap()
        );
    }

    #[test]
    fn wegame_only_blocks_the_wegame_edition_and_programs_are_deduplicated() {
        let mut running = Running::default();
        running.check("WEGAME.exe", || None);
        assert!(running.blockers(false).is_empty());
        assert_eq!(serde_json::json!(running)["wegame"], true);
        let mut running = Running::default();
        for name in [
            "wegame.EXE",
            "KRLauncher.exe",
            GAME_EXE,
            "Client-Win64-Shipping.exe",
        ] {
            running.check(name, || panic!("unexpected path lookup"));
        }
        assert_eq!(running.blockers(true), [Game, Launcher, WeGame]);
        assert_eq!(running.blockers(false), [Game, Launcher]);
    }

    #[test]
    fn generic_launcher_names_require_a_kuro_installation() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        fs::create_dir_all(dir.join("Assets")).unwrap();
        let mut running = Running::default();
        running.check("launcher.exe", || Some(dir.join("launcher.exe")));
        assert!(running.blockers(false).is_empty());
        fs::write(dir.join("Assets/KRApp.conf"), b"fixture").unwrap();
        for name in ["launcher.exe", "Launcher_Main.exe"] {
            let mut running = Running::default();
            running.check(name, || Some(dir.join(name)));
            assert_eq!(running.blockers(false), [Launcher]);
        }
        fs::remove_dir_all(dir).unwrap();
    }
}
