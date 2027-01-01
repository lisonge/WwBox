//! Session crypto: CRC32 framing checksum, AES-256-ECB payload cipher with the
//! per-sequence single-byte XOR and PKCS#7 padding, and the RSA private-key
//! unwrap of the 112 ProtoKeyResponse AES key.
//!
//! Keys are the extracted client RSA key pair (raw little-endian bytes, exactly
//! as embedded in libUE4.so `.rodata`). The server public key is not needed by
//! the client. Key material is injected at build time from the environment or
//! the workspace `.env` file; see `build.rs`.

use crate::secrets::{CLIENT_D_HEX, CLIENT_N_HEX};
use aes::cipher::generic_array::GenericArray;
use aes::cipher::{BlockDecrypt, BlockEncrypt, KeyInit};
use num_bigint::BigUint;

const KEY_SIZE: usize = 256;

fn from_le_hex(hex: &str) -> BigUint {
    let mut bytes = (0..hex.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&hex[i..i + 2], 16))
        .collect::<Result<Vec<u8>, _>>()
        .expect("embedded RSA key is valid hex");
    bytes.reverse();
    BigUint::from_bytes_be(&bytes)
}

fn client_key() -> &'static (BigUint, BigUint) {
    use std::sync::OnceLock;
    static KEY: OnceLock<(BigUint, BigUint)> = OnceLock::new();
    KEY.get_or_init(|| (from_le_hex(CLIENT_N_HEX), from_le_hex(CLIENT_D_HEX)))
}

/// Mimics `FRsaEncryption::DecryptBuffer`: RSA private decrypt of each 256-byte
/// PKCS#1 v1.5 chunk; concatenates the padded payloads.
pub fn rsa_priv_decrypt(block: &[u8]) -> Option<Vec<u8>> {
    let chunks = block.len() / KEY_SIZE;
    if chunks < 1 {
        return None;
    }
    let (n, d) = client_key();
    let mut out = Vec::with_capacity(chunks * KEY_SIZE);
    for chunk in block.chunks_exact(KEY_SIZE) {
        let c = BigUint::from_bytes_be(chunk);
        let m = c.modpow(d, n);
        let em = m.to_bytes_be();
        let mut padded = vec![0u8; KEY_SIZE - em.len()];
        padded.extend_from_slice(&em);
        let em = padded;
        if em[0] != 0x00 || em[1] != 0x02 {
            return None;
        }
        let separator = em.iter().skip(2).position(|b| *b == 0)? + 2;
        out.extend_from_slice(&em[separator + 1..]);
    }
    Some(out)
}

/// `FAesEncryption::EncryptBuffer` (path +0x31 == 1): single-byte XOR at the
/// sequence position, PKCS#7 padding, AES-256-ECB.
pub fn aes_encrypt_payload(key: &[u8; 32], plain: &[u8], seq: u32) -> Vec<u8> {
    let mut buf = plain.to_vec();
    if !buf.is_empty() {
        let len = buf.len();
        buf[seq as usize % len] ^= key[seq as usize & 31];
    }
    let pad = 16 - (buf.len() % 16);
    buf.extend(std::iter::repeat_n(pad as u8, pad));
    let cipher = aes::Aes256::new(key.into());
    for block in buf.chunks_exact_mut(16) {
        cipher.encrypt_block(GenericArray::from_mut_slice(block));
    }
    buf
}

/// Inverse of [`aes_encrypt_payload`]; validates PKCS#7 padding.
pub fn aes_decrypt_payload(key: &[u8; 32], payload: &[u8], seq: u32) -> Option<Vec<u8>> {
    // An empty encrypted payload (e.g. the bare 104/106 ack responses and
    // empty server pushes) carries no ciphertext and decodes to empty plaintext.
    if payload.is_empty() {
        return Some(Vec::new());
    }
    if payload.len() % 16 != 0 {
        return None;
    }
    let cipher = aes::Aes256::new(key.into());
    let mut raw = payload.to_vec();
    for block in raw.chunks_exact_mut(16) {
        cipher.decrypt_block(GenericArray::from_mut_slice(block));
    }
    let pad = *raw.last()?;
    if pad < 1 || pad > 16 || raw.len() < pad as usize {
        return None;
    }
    let data_len = raw.len() - pad as usize;
    if raw[data_len..].iter().any(|b| *b != pad) {
        return None;
    }
    raw.truncate(data_len);
    if !raw.is_empty() {
        let len = raw.len();
        raw[seq as usize % len] ^= key[seq as usize & 31];
    }
    Some(raw)
}

pub fn crc32(data: &[u8]) -> u32 {
    crc32fast::hash(data)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn key_material_has_expected_magnitude() {
        let (n, d) = client_key();
        assert_eq!(n.to_bytes_be().len(), KEY_SIZE);
        assert!(d.to_bytes_be().len() <= KEY_SIZE);
    }

    #[test]
    fn aes_roundtrip_with_sequence_xor() {
        let key = [0x42u8; 32];
        let plain = b"hello world, this is not 16-aligned";
        for seq in [0u32, 1, 17, 12345] {
            let encrypted = aes_encrypt_payload(&key, plain, seq);
            assert_eq!(encrypted.len() % 16, 0);
            let decrypted = aes_decrypt_payload(&key, &encrypted, seq).unwrap();
            assert_eq!(decrypted, plain);
        }
    }

    #[test]
    fn aes_rejects_corrupted_padding() {
        let key = [0x11u8; 32];
        let encrypted = aes_encrypt_payload(&key, b"data", 0);
        let mut corrupted = encrypted.clone();
        let last = corrupted.len() - 1;
        corrupted[last] ^= 0xFF;
        assert!(aes_decrypt_payload(&key, &corrupted, 0).is_none());
    }

    #[test]
    fn crc32_matches_known_vector() {
        assert_eq!(crc32(b"123456789"), 0xCBF43926);
    }

    /// Known-answer test: a 112 key blob recorded from the live server
    /// unwraps to the recorded session AES key.
    #[test]
    fn recorded_handshake_unwraps_session_key() {
        let key = rsa_priv_decrypt(&crate::fixtures::hex_bytes(crate::fixtures::KEY_BLOB)).unwrap();
        assert_eq!(
            key,
            crate::fixtures::hex_bytes(crate::fixtures::UNWRAPPED_KEY)
        );
    }
}
