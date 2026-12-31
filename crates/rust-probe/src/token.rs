use anyhow::{Context, Result, ensure};
use std::{
    io,
    mem::size_of,
    os::windows::io::{AsRawHandle, FromRawHandle, OwnedHandle},
    ptr::null_mut,
};
use windows_sys::Win32::{
    Foundation::{ERROR_INSUFFICIENT_BUFFER, LUID},
    Security::{
        GetTokenInformation, LUID_AND_ATTRIBUTES, LookupPrivilegeValueW, SE_DEBUG_NAME,
        SE_PRIVILEGE_ENABLED, TOKEN_ELEVATION, TOKEN_QUERY, TokenElevation, TokenPrivileges,
    },
    System::Threading::{GetCurrentProcess, OpenProcessToken},
};

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TokenStatus {
    pub elevated: bool,
    pub se_debug_privilege: &'static str,
}

fn state(attributes: Option<u32>) -> &'static str {
    match attributes {
        None => "absent",
        Some(bits) if bits & SE_PRIVILEGE_ENABLED != 0 => "enabled",
        Some(_) => "disabled",
    }
}

/// Query the current process token. No changes to privileges or impersonation.
pub fn token_status() -> Result<TokenStatus> {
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
    Ok(TokenStatus {
        elevated: elevation.TokenIsElevated != 0,
        se_debug_privilege: state(attributes),
    })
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
