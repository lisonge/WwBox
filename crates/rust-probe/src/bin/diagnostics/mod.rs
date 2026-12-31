use anyhow::{Context, Result, bail};
use std::{
    io,
    mem::size_of,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{ERROR_NOT_ALL_ASSIGNED, ERROR_SUCCESS, LUID, SetLastError},
    Security::{
        AdjustTokenPrivileges, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_DEBUG_NAME,
        SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES, TOKEN_PRIVILEGES, TOKEN_QUERY,
    },
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

pub(super) fn token_status() -> Result<String> {
    let status = wuwa_rust_probe::token::token_status()?;
    Ok(format!(
        "elevated={} SeDebugPrivilege={}",
        status.elevated, status.se_debug_privilege
    ))
}

/// Enable SeDebugPrivilege on the collector's own token. No impersonation and no game access.
pub(super) fn enable_debug_privilege() -> Result<String> {
    let mut handle = null_mut();
    if unsafe {
        OpenProcessToken(
            GetCurrentProcess(),
            TOKEN_QUERY | TOKEN_ADJUST_PRIVILEGES,
            &mut handle,
        )
    } == 0
    {
        return Err(io::Error::last_os_error()).context("OpenProcessToken");
    }
    let token = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut debug = LUID::default();
    if unsafe { LookupPrivilegeValueW(std::ptr::null(), SE_DEBUG_NAME, &mut debug) } == 0 {
        return Err(io::Error::last_os_error()).context("LookupPrivilegeValueW");
    }
    let requested = TOKEN_PRIVILEGES {
        PrivilegeCount: 1,
        Privileges: [LUID_AND_ATTRIBUTES {
            Luid: debug,
            Attributes: SE_PRIVILEGE_ENABLED,
        }],
    };
    unsafe { SetLastError(0) };
    if unsafe {
        AdjustTokenPrivileges(
            token.as_raw_handle(),
            0,
            &requested,
            size_of::<TOKEN_PRIVILEGES>() as u32,
            null_mut(),
            null_mut(),
        )
    } == 0
    {
        return Err(io::Error::last_os_error()).context("AdjustTokenPrivileges");
    }
    match io::Error::last_os_error().raw_os_error() {
        Some(code) if code == ERROR_SUCCESS as i32 => Ok("AdjustTokenPrivileges: OK".to_owned()),
        Some(code) if code == ERROR_NOT_ALL_ASSIGNED as i32 => {
            Ok("AdjustTokenPrivileges: ERROR_NOT_ALL_ASSIGNED (1300)".to_owned())
        }
        code => bail!("Unexpected AdjustTokenPrivileges result: {code:?}"),
    }
}
