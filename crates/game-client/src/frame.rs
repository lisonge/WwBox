//! Gateway TCP framing: `[3B LE total][frame]`, frame = `[type/flags]` header +
//! payload. Type 1 request and 2 response carry a 13-byte header
//! `[type][seq u32][rpc u16][msg u16][crc u32]`; pushes use 11 bytes
//! `[type][seq u32][msg u16][crc u32]`. Payloads are AES-encrypted after the
//! 111/112 handshake; flag 0x10 marks zlib-compressed messages
//! `[4B LE raw size][zlib]`.
use crate::crypto::{self, aes_decrypt_payload, aes_encrypt_payload};
use anyhow::{Context, Result, anyhow, bail};
use std::{
    io::{Read, Write},
    net::TcpStream,
    time::{Duration, Instant},
};

pub const MSG_PROTO_KEY_REQUEST: u16 = 111;
pub const MSG_PROTO_KEY_RESPONSE: u16 = 112;
pub const MSG_ENTER_GAME: u16 = 105;
pub const MSG_HEARTBEAT: u16 = 117;
const PLAINTEXT_MSGS: [u16; 2] = [111, 112];
const FLAG_COMPRESSED: u8 = 0x10;

#[derive(Clone)]
pub struct Frame {
    pub msg: u16,
    pub rpc: u16,
    pub kind: u8,
    pub seq: u32,
    pub plain: Vec<u8>,
}

pub struct Gateway {
    stream: TcpStream,
    buf: Vec<u8>,
    pub aes_key: Option<[u8; 32]>,
    seq: u32,
    rpc: u32,
    pub pushes: Vec<Frame>,
    pub timeout: Duration,
    /// Set once the server closes the connection (read of 0 bytes).
    pub closed: bool,
}

impl Gateway {
    pub fn connect(host: &str, port: u16, timeout: Duration) -> Result<Self> {
        let stream = TcpStream::connect((host, port)).with_context(|| format!("connect {host}:{port}"))?;
        stream.set_read_timeout(Some(timeout))?;
        stream.set_write_timeout(Some(timeout))?;
        Ok(Self {
            stream,
            buf: Vec::new(),
            aes_key: None,
            seq: 0,
            rpc: 0,
            pushes: Vec::new(),
            timeout,
            closed: false,
        })
    }

    fn is_plaintext(&self, msg: u16) -> bool {
        self.aes_key.is_none() || PLAINTEXT_MSGS.contains(&msg)
    }

    pub fn send(&mut self, msg: u16, body: &[u8]) -> Result<Frame> {
        self.seq = self.seq.wrapping_add(1);
        self.rpc = self.rpc.wrapping_add(1);
        let (seq, rpc) = (self.seq, self.rpc as u16);
        let payload = if self.is_plaintext(msg) {
            body.to_vec()
        } else {
            let key = self.aes_key.expect("checked by is_plaintext");
            aes_encrypt_payload(&key, body, seq)
        };
        let crc = crypto::crc32(&payload);
        let mut frame = Vec::with_capacity(13 + payload.len());
        frame.push(0x01);
        frame.extend_from_slice(&seq.to_le_bytes());
        frame.extend_from_slice(&rpc.to_le_bytes());
        frame.extend_from_slice(&msg.to_le_bytes());
        frame.extend_from_slice(&crc.to_le_bytes());
        frame.extend_from_slice(&payload);
        let total = frame.len();
        let mut wire = Vec::with_capacity(3 + total);
        wire.extend_from_slice(&(total as u32).to_le_bytes()[..3]);
        wire.extend_from_slice(&frame);
        self.stream
            .write_all(&wire)
            .context("gateway write failed")?;
        self.recv_response(rpc)
    }

    pub fn send_fire_and_forget(&mut self, msg: u16, body: &[u8]) -> Result<()> {
        self.seq = self.seq.wrapping_add(1);
        self.rpc = self.rpc.wrapping_add(1);
        let (seq, rpc) = (self.seq, self.rpc as u16);
        let payload = if self.is_plaintext(msg) {
            body.to_vec()
        } else {
            let key = self.aes_key.expect("checked by is_plaintext");
            aes_encrypt_payload(&key, body, seq)
        };
        let crc = crypto::crc32(&payload);
        let mut frame = Vec::with_capacity(13 + payload.len());
        frame.push(0x01);
        frame.extend_from_slice(&seq.to_le_bytes());
        frame.extend_from_slice(&rpc.to_le_bytes());
        frame.extend_from_slice(&msg.to_le_bytes());
        frame.extend_from_slice(&crc.to_le_bytes());
        frame.extend_from_slice(&payload);
        let total = frame.len();
        let mut wire = Vec::with_capacity(3 + total);
        wire.extend_from_slice(&(total as u32).to_le_bytes()[..3]);
        wire.extend_from_slice(&frame);
        self.stream
            .write_all(&wire)
            .context("gateway write failed")?;
        Ok(())
    }

    /// Read a single raw frame from the wire.
    fn read_frame(&mut self) -> Result<Vec<u8>> {
        self.fill(3)?;
        let total = u32::from_le_bytes([self.buf[0], self.buf[1], self.buf[2], 0]) as usize;
        self.fill(3 + total)?;
        let frame = self.buf[3..3 + total].to_vec();
        self.buf.drain(..3 + total);
        Ok(frame)
    }

    fn fill(&mut self, n: usize) -> Result<()> {
        while self.buf.len() < n {
            let mut chunk = [0u8; 65536];
            let read = self
                .stream
                .read(&mut chunk)
                .map_err(|error| anyhow!("gateway read failed: {error}"))?;
            if read == 0 {
                self.closed = true;
                bail!("gateway closed the connection");
            }
            self.buf.extend_from_slice(&chunk[..read]);
        }
        Ok(())
    }

    /// Decode one frame; pushes are stored and reported as `None`.
    pub fn handle_frame(&mut self, frame: &[u8]) -> Result<Option<Frame>> {
        let first = *frame.first().context("empty frame")?;
        let kind = first & 0x0F;
        let flags = first & 0xF0;
        let (seq, rpc, msg, _crc, payload) = if kind == 1 || kind == 2 {
            (
                u32::from_le_bytes(frame[1..5].try_into()?),
                u16::from_le_bytes(frame[5..7].try_into()?),
                u16::from_le_bytes(frame[7..9].try_into()?),
                u32::from_le_bytes(frame[9..13].try_into()?),
                &frame[13..],
            )
        } else {
            (
                u32::from_le_bytes(frame[1..5].try_into()?),
                0u16,
                u16::from_le_bytes(frame[5..7].try_into()?),
                u32::from_le_bytes(frame[7..11].try_into()?),
                &frame[11..],
            )
        };
        if kind == 3 {
            bail!("server exception frame (msg {msg}, seq {seq})");
        }
        // The header CRC is computed over the plaintext payload by the server,
        // so it never matches the ciphertext of compressed frames — it cannot
        // be used as a receive-side check. Frames that fail decryption are
        // skipped instead, matching the reference client's tolerance.
        let plain = if flags & FLAG_COMPRESSED != 0 {
            if payload.len() < 4 {
                return Ok(None);
            }
            let raw_size = u32::from_le_bytes(payload[..4].try_into()?);
            let compressed = if self.is_plaintext(msg) {
                payload[4..].to_vec()
            } else {
                let key = self.aes_key.expect("checked by is_plaintext");
                aes_decrypt_payload(&key, &payload[4..], seq).ok_or_else(|| {
                    anyhow!("decrypting compressed payload of msg {msg} failed")
                })?
            };
            let mut decoder = flate2::read::ZlibDecoder::new(compressed.as_slice());
            let mut plain = Vec::new();
            if decoder.read_to_end(&mut plain).is_err() || plain.len() as u32 != raw_size {
                return Ok(None);
            }
            plain
        } else if self.is_plaintext(msg) {
            payload.to_vec()
        } else {
            let key = self.aes_key.expect("checked by is_plaintext");
            let Some(plain) = aes_decrypt_payload(&key, payload, seq) else {
                return Ok(None);
            };
            plain
        };
        let frame = Frame {
            msg,
            rpc,
            kind,
            seq,
            plain,
        };
        if kind != 1 && kind != 2 {
            self.pushes.push(frame.clone());
        }
        Ok(if kind == 2 { Some(frame) } else { None })
    }

    /// Read frames until the response with `rpc` arrives; unrelated messages
    /// (pushes, other responses) are recorded or skipped.
    fn recv_response(&mut self, rpc: u16) -> Result<Frame> {
        loop {
            let frame = self.read_frame()?;
            if frame.is_empty() {
                continue;
            }
            if let Some(decoded) = self.handle_frame(&frame)? {
                if decoded.rpc == rpc {
                    return Ok(decoded);
                }
            }
        }
    }

    /// Collect pushes for a while; read errors are ignored after the deadline.
    pub fn drain(&mut self, seconds: f64) {
        let deadline = Instant::now() + Duration::from_secs_f64(seconds);
        let saved = self.timeout;
        self.stream.set_read_timeout(Some(Duration::from_millis(500))).ok();
        while Instant::now() < deadline {
            match self.read_frame() {
                Ok(frame) if !frame.is_empty() => {
                    if self.handle_frame(&frame).is_err() {
                        continue;
                    }
                }
                Ok(_) => continue,
                Err(error) => {
                    if error.to_string().contains("closed") {
                        break;
                    }
                    continue;
                }
            }
        }
        self.stream.set_read_timeout(Some(saved)).ok();
    }
}
