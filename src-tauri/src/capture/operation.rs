use super::diagnostic::capture_diagnostic;
use crate::{events::StateChanged, host::Host, storage};
use anyhow::{Result, ensure};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use tauri::Manager;
use tauri_specta::Event;
use wuwa_protocol::{
    CaptureReceipt, CollectionDiagnostic, CollectionStage, DesktopState, ErrorCode, HistoryEntry,
    HostError, SdkStatus,
};
use wuwa_rust_probe::CaptureError;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(super) enum Task {
    Capture,
    PrepareSdk,
    DeleteSdk,
}

pub(super) struct RunningTask {
    kind: Task,
    flag: Arc<AtomicBool>,
}

pub struct Operations {
    active: Option<Arc<AtomicBool>>,
    stage: CollectionStage,
    history: Option<Vec<HistoryEntry>>,
    receipt: Option<CaptureReceipt>,
    sdk: Option<SdkStatus>,
    diagnostic: Option<CollectionDiagnostic>,
    error: Option<String>,
}

impl Operations {
    pub fn new() -> Self {
        Self {
            active: None,
            stage: CollectionStage::Ready,
            history: None,
            receipt: None,
            sdk: None,
            diagnostic: None,
            error: None,
        }
    }

    fn snapshot(&self) -> DesktopState {
        DesktopState {
            stage: self.stage,
            busy: self.active.is_some(),
            history: self.history.clone(),
            capture_result: self.receipt.clone(),
            sdk_status: self.sdk.clone(),
            collection_diagnostic: self.diagnostic.clone(),
            error: self.error.clone(),
        }
    }

    fn begin(&mut self, task: Task) -> Result<Arc<AtomicBool>> {
        ensure!(self.active.is_none(), HostError::new(ErrorCode::Busy));
        let flag = Arc::new(AtomicBool::new(false));
        self.active = Some(flag.clone());
        self.stage = match task {
            Task::Capture => CollectionStage::Preparing,
            Task::PrepareSdk | Task::DeleteSdk => CollectionStage::WeGamePreparing,
        };
        self.receipt = None;
        self.sdk = None;
        self.diagnostic = None;
        self.error = None;
        Ok(flag)
    }

    fn cancel(&mut self) {
        if let Some(flag) = &self.active {
            flag.store(true, Ordering::Relaxed);
        }
        self.stage = CollectionStage::Stopping;
    }

    fn finish(
        &mut self,
        stage: CollectionStage,
        diagnostic: Option<CollectionDiagnostic>,
        error: Option<String>,
    ) {
        self.active = None;
        self.stage = stage;
        self.diagnostic = diagnostic;
        self.error = error;
    }
}

fn outcome(result: &Result<()>, cancelled: bool) -> CollectionStage {
    if cancelled {
        return CollectionStage::Cancelled;
    }
    match result {
        Ok(()) => CollectionStage::Completed,
        Err(error) => match error.downcast_ref::<CaptureError>() {
            Some(CaptureError::CloseFailed) => CollectionStage::CloseFailed,
            Some(CaptureError::GameExited) => CollectionStage::GameExited,
            _ => CollectionStage::Failed,
        },
    }
}

impl Host {
    pub fn snapshot(&self) -> DesktopState {
        self.operations.lock().unwrap().snapshot()
    }
    pub fn is_busy(&self) -> bool {
        self.operations.lock().unwrap().active.is_some()
    }
    pub fn require_idle(&self) -> Result<()> {
        ensure!(!self.is_busy(), HostError::new(ErrorCode::Busy));
        Ok(())
    }
    pub fn refresh_history(&self) -> Result<()> {
        let history = storage::history(&self.dir)?;
        self.operations.lock().unwrap().history = Some(history);
        Ok(())
    }
    pub fn emit(&self) {
        let _ = StateChanged(self.snapshot()).emit(&self.app);
    }
    fn publish_stage(&self) {
        if let Some(window) = self.app.get_webview_window("main") {
            let _ = window.set_always_on_top(self.is_busy());
        }
        self.emit();
    }
    pub(super) fn progress(&self, stage: CollectionStage, sdk: Option<SdkStatus>) {
        {
            let mut state = self.operations.lock().unwrap();
            state.stage = stage;
            if sdk.is_some() {
                state.sdk = sdk;
            }
        }
        self.publish_stage();
    }
    pub(super) fn record_capture(&self, receipt: CaptureReceipt) {
        self.operations.lock().unwrap().receipt = Some(receipt);
    }
    pub fn cancel(&self) {
        self.operations.lock().unwrap().cancel();
        self.publish_stage();
    }
    pub(super) fn begin(&self, task: Task) -> Result<RunningTask> {
        let flag = self.operations.lock().unwrap().begin(task)?;
        self.publish_stage();
        Ok(RunningTask { kind: task, flag })
    }
    pub(super) async fn run_task(
        self: &Arc<Self>,
        task: RunningTask,
        diagnostic_dir: Option<&std::path::Path>,
        work: impl FnOnce(Arc<AtomicBool>) -> Result<()> + Send + 'static,
    ) -> Result<bool> {
        let flag = task.flag.clone();
        let result = tauri::async_runtime::spawn_blocking(move || work(flag)).await;
        let joined = result.is_ok();
        let result = result.map_err(anyhow::Error::from).and_then(|v| v);
        let success = result.is_ok();
        let stage = outcome(&result, task.flag.load(Ordering::Relaxed));
        let current_stage = self.operations.lock().unwrap().stage;

        let diagnostic = result
            .as_ref()
            .err()
            .filter(|_| stage == CollectionStage::Failed)
            .map(|error| {
                let value = capture_diagnostic(error, current_stage, diagnostic_dir);
                if let Some(dir) = diagnostic_dir {
                    let _ = storage::write(
                        &dir.join("diagnostic.json"),
                        &serde_json::to_value(&value).unwrap(),
                    );
                }
                value
            });

        let message = diagnostic.as_ref().map(|_| self.text("desktop", "failed"));
        self.operations
            .lock()
            .unwrap()
            .finish(stage, diagnostic, message);
        self.publish_stage();
        if self.close_when_idle.load(Ordering::Relaxed) {
            self.app.exit(0);
        }
        // The existing SDK command emits Completed before SdkReady.
        if task.kind == Task::PrepareSdk && success {
            self.progress(CollectionStage::SdkReady, None);
        }
        if !joined {
            result?;
        }
        Ok(success)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn operations_share_exclusion_cancellation_and_reset() {
        let mut tasks = Operations::new();
        let flag = tasks.begin(Task::Capture).unwrap();
        assert!(tasks.snapshot().busy);
        assert_eq!(
            tasks
                .begin(Task::PrepareSdk)
                .unwrap_err()
                .downcast_ref::<HostError>()
                .unwrap()
                .code,
            ErrorCode::Busy
        );
        tasks.cancel();
        assert_eq!(tasks.snapshot().stage, CollectionStage::Stopping);
        let stage = outcome(&Ok(()), flag.load(Ordering::Relaxed));
        tasks.finish(stage, None, None);
        assert!(!tasks.snapshot().busy);
        assert_eq!(tasks.snapshot().stage, CollectionStage::Cancelled);
        let next = tasks.begin(Task::DeleteSdk).unwrap();
        assert!(!next.load(Ordering::Relaxed));
        assert_eq!(tasks.snapshot().stage, CollectionStage::WeGamePreparing);
    }

    #[test]
    fn terminal_stages_follow_typed_errors_through_context() {
        for (error, stage) in [
            (CaptureError::CloseFailed, CollectionStage::CloseFailed),
            (CaptureError::GameExited, CollectionStage::GameExited),
        ] {
            let result = Err(anyhow::Error::new(error).context("capture"));
            assert_eq!(outcome(&result, false), stage);
            assert_eq!(outcome(&result, true), CollectionStage::Cancelled);
        }
        assert_eq!(
            outcome(&Err(anyhow::anyhow!("ordinary error")), false),
            CollectionStage::Failed
        );
    }
}
