use crate::{events::StateChanged, host::Host, storage};
use anyhow::{Result, ensure};
use tauri_specta::Event;
use wuwa_protocol::{DesktopState, ErrorCode, HistoryEntry, HostError};

#[derive(Default)]
pub struct Operations {
    busy: bool,
    history: Option<Vec<HistoryEntry>>,
}

impl Operations {
    fn require_idle(&self) -> Result<()> {
        ensure!(!self.busy, HostError::new(ErrorCode::Busy));
        Ok(())
    }

    fn begin_capture(&mut self) -> Result<()> {
        self.require_idle()?;
        self.busy = true;
        Ok(())
    }

    fn snapshot(&self) -> DesktopState {
        DesktopState {
            busy: self.busy,
            history: self.history.clone(),
        }
    }
}

impl Host {
    pub fn snapshot(&self) -> DesktopState {
        self.operations.lock().unwrap().snapshot()
    }
    pub fn is_busy(&self) -> bool {
        self.operations.lock().unwrap().busy
    }
    pub fn require_idle(&self) -> Result<()> {
        self.operations.lock().unwrap().require_idle()
    }
    pub fn begin_capture(&self) -> Result<()> {
        self.operations.lock().unwrap().begin_capture()?;
        self.emit();
        Ok(())
    }
    pub fn end_capture(&self) {
        self.operations.lock().unwrap().busy = false;
        self.emit();
    }
    pub fn refresh_history(&self) -> Result<()> {
        let history = storage::history(&self.dir)?;
        self.operations.lock().unwrap().history = Some(history);
        Ok(())
    }
    pub fn emit(&self) {
        let _ = StateChanged(self.snapshot()).emit(&self.app);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_capture_blocks_other_captures_and_idle_only_commands() {
        let mut state = Operations::default();
        state.begin_capture().unwrap();
        assert!(state.snapshot().busy);
        for error in [state.require_idle(), state.begin_capture()] {
            assert_eq!(
                error.unwrap_err().downcast::<HostError>().unwrap().code,
                ErrorCode::Busy
            );
        }
    }
}
