//! Recorded fixtures from a verified live session (2027-01-01, CN official).
//! The 112 ProtoKeyResponse key blob unwraps, with the embedded RSA private
//! key, exactly to the AES key the client used for the rest of the session.
//!
//! Real values are injected at build time; see `build.rs`.

pub(crate) use crate::secrets::{KEY_BLOB, UNWRAPPED_KEY};

pub fn hex_bytes(hex: &str) -> Vec<u8> {
    hex.as_bytes()
        .chunks_exact(2)
        .map(|b| u8::from_str_radix(std::str::from_utf8(b).unwrap(), 16).unwrap())
        .collect()
}
