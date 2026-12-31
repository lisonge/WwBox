#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CaptureError {
    OpenRuntime,
    WindowTimeout,
    LoginTimeout,
    GameExited,
    CloseFailed,
    AccountUnknown,
    SessionChanged,
    AccountChanged,
    ResourcesChanged,
    HeapFailed,
}

impl std::fmt::Display for CaptureError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(match self {
            Self::OpenRuntime => "open game runtime",
            Self::WindowTimeout => "waiting for the game window timed out",
            Self::LoginTimeout => "login timed out",
            Self::GameExited => "game exited before synchronization",
            Self::CloseFailed => "closeFailed",
            Self::AccountUnknown => "no UID in current game session",
            Self::SessionChanged => "account changed in current game session",
            Self::AccountChanged => "account changed",
            Self::ResourcesChanged => "game resources changed",
            Self::HeapFailed => "collect achievement heap",
        })
    }
}

impl std::error::Error for CaptureError {}
