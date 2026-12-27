use anyhow::{Context, Result, bail, ensure};
use std::{
    io,
    mem::size_of,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_NOT_ALL_ASSIGNED, ERROR_SUCCESS, LUID, SetLastError},
    Security::{
        AdjustTokenPrivileges, GetTokenInformation, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW,
        SE_DEBUG_NAME, SE_PRIVILEGE_ENABLED, TOKEN_ADJUST_PRIVILEGES, TOKEN_ELEVATION, TOKEN_QUERY,
        TOKEN_PRIVILEGES, TokenElevation, TokenPrivileges,
    },
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

fn state(attributes: Option<u32>) -> &'static str {
    match attributes {
        None => "absent",
        Some(bits) if bits & SE_PRIVILEGE_ENABLED != 0 => "enabled",
        Some(_) => "disabled",
    }
}

/// Query the CLI's own process token. No changes to privileges or impersonation.
pub(super) fn token_status() -> Result<String> {
    let mut handle = null_mut();
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut handle) } == 0 {
        return Err(io::Error::last_os_error()).context("OpenProcessToken");
    }
    let token = unsafe { OwnedHandle::from_raw_handle(handle) };
    let mut debug = LUID::default();
    if unsafe { LookupPrivilegeValueW(std::ptr::null(), SE_DEBUG_NAME, &mut debug) } == 0 {
        return Err(io::Error::last_os_error()).context("LookupPrivilegeValueW");
    }
    let mut elevation = TOKEN_ELEVATION::default();
    let mut len = 0;
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenElevation,
            (&raw mut elevation).cast(),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut len,
        )
    } == 0
    {
        return Err(io::Error::last_os_error()).context("TokenElevation");
    }
    let mut needed = 0;
    let ok = unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenPrivileges,
            null_mut(),
            0,
            &mut needed,
        )
    };
    if ok == 0 {
        let error = io::Error::last_os_error();
        if error.raw_os_error() != Some(ERROR_INSUFFICIENT_BUFFER as i32) {
            return Err(error).context("TokenPrivileges size");
        }
    }
    // TOKEN_PRIVILEGES is a DWORD count followed by LUID_AND_ATTRIBUTES entries.
    let mut words = vec![0u32; (needed as usize).div_ceil(size_of::<u32>())];
    if unsafe {
        GetTokenInformation(
            token.as_raw_handle(),
            TokenPrivileges,
            words.as_mut_ptr().cast(),
            needed,
            &mut len,
        )
    } == 0
    {
        return Err(io::Error::last_os_error()).context("TokenPrivileges");
    }
    let (&count, data) = words.split_first().context("Missing privilege count")?;
    // Both representations contain only 32-bit integers, valid for all bit patterns.
    let (head, entries, _) = unsafe { data.align_to::<LUID_AND_ATTRIBUTES>() };
    ensure!(
        head.is_empty() && count as usize <= entries.len(),
        "Invalid privilege list"
    );
    let attributes = entries[..count as usize]
        .iter()
        .find(|p| p.Luid.LowPart == debug.LowPart && p.Luid.HighPart == debug.HighPart)
        .map(|p| p.Attributes);
    Ok(format!(
        "elevated={} SeDebugPrivilege={}",
        elevation.TokenIsElevated != 0,
        state(attributes)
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

#[cfg(test)]
mod tests {
    use super::*;
    use windows_sys::Win32::Security::SE_PRIVILEGE_ENABLED_BY_DEFAULT;

    #[test]
    fn distinguishes_current_state_from_default() {
        assert_eq!(state(None), "absent");
        assert_eq!(state(Some(0)), "disabled");
        assert_eq!(state(Some(SE_PRIVILEGE_ENABLED_BY_DEFAULT)), "disabled");
        assert_eq!(
            state(Some(SE_PRIVILEGE_ENABLED | SE_PRIVILEGE_ENABLED_BY_DEFAULT)),
            "enabled"
        );
    }
}
