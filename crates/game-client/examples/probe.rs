//! Verbose probe: handshake -> login -> enter, printing every frame and any
//! decrypt failure raw bytes. Manual debugging tool.
//! Usage: cargo run -p wuwa-game-client --example probe -- <game exe or dir>
use std::io::{Read, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};
use wuwa_game_client::loginfo::GameCredentials;
use wuwa_game_client::{api_login, build_login_request, crypto, pb};

fn main() {
    let path = std::path::PathBuf::from(
        std::env::args().nth(1).expect("usage: probe <game exe or dir>"),
    );
    let root = path.parent().unwrap_or(&path).to_path_buf();
    let credentials = GameCredentials::from_game_root(&root).expect("credentials");
    let login = api_login(&credentials).expect("api login");
    println!("[tcp] connect {}:{} key={}", login.host, login.port, login.session_token[..8].to_string());
    let mut stream = TcpStream::connect((login.host.as_str(), login.port)).expect("connect");
    stream.set_read_timeout(Some(Duration::from_secs(8))).unwrap();
    let mut gw = ProbeGw { stream, buf: Vec::new(), aes_key: None, seq: 0 };

    // 111 -> 112
    let trace = uuid::Uuid::new_v4().simple().to_string().to_uppercase();
    let key_req = pb::cat(&[&pb::f_varint(1, 1), &pb::f_str(2, &trace)]);
    let resp = gw.rpc(111, &key_req, "111");
    let m = pb::Message::parse(&resp).expect("112 pb");
    let blob = m.bytes(3).expect("blob");
    let key = crypto::rsa_priv_decrypt(&blob).expect("rsa");
    println!("[112] aes key len {}", key.len());
    gw.aes_key = Some(key.try_into().unwrap());

    // 103
    let login_req = build_login_request(&credentials, &login.session_token, &trace);
    let _ = gw.rpc(103, &login_req, "103");

    // 105
    let enter_req = pb::cat(&[&pb::f_varint(1, 8), &pb::f_varint(3, 1), &pb::f_bytes(4, b"")]);
    let _ = gw.rpc(105, &enter_req, "105");
    println!("[done] survived enter");
    let ach = gw.rpc(23333, b"", "23333");
    println!("[23333] response plain len={} head={}", ach.len(), hex(&ach[..ach.len().min(64)]));
}

struct ProbeGw {
    stream: TcpStream,
    buf: Vec<u8>,
    aes_key: Option<[u8; 32]>,
    seq: u32,
}

impl ProbeGw {
    fn rpc(&mut self, msg: u16, body: &[u8], tag: &str) -> Vec<u8> {
        self.seq += 1;
        let seq = self.seq;
        let payload = match self.aes_key {
            Some(key) if msg != 111 && msg != 112 => crypto::aes_encrypt_payload(&key, body, seq),
            _ => body.to_vec(),
        };
        let crc = crypto::crc32(&payload);
        let mut frame = Vec::new();
        frame.push(0x01);
        frame.extend_from_slice(&seq.to_le_bytes());
        frame.extend_from_slice(&(seq as u16).to_le_bytes());
        frame.extend_from_slice(&msg.to_le_bytes());
        frame.extend_from_slice(&crc.to_le_bytes());
        frame.extend_from_slice(&payload);
        let wire = [(frame.len() as u32).to_le_bytes()[..3].to_vec(), frame].concat();
        self.stream.write_all(&wire).unwrap();
        println!("[{tag}] sent seq={seq}");
        self.wait_response(tag)
    }

    fn wait_response(&mut self, tag: &str) -> Vec<u8> {
        let deadline = Instant::now() + Duration::from_secs(10);
        loop {
            if Instant::now() > deadline {
                panic!("[{tag}] timeout");
            }
            let frame = self.read_frame();
            let b0 = frame[0];
            let kind = b0 & 0x0F;
            let flags = b0 & 0xF0;
            let (seq, rpc, msg, payload) = if kind == 1 || kind == 2 {
                (
                    u32::from_le_bytes(frame[1..5].try_into().unwrap()),
                    u16::from_le_bytes(frame[5..7].try_into().unwrap()),
                    u16::from_le_bytes(frame[7..9].try_into().unwrap()),
                    &frame[13..],
                )
            } else {
                (
                    u32::from_le_bytes(frame[1..5].try_into().unwrap()),
                    0u16,
                    u16::from_le_bytes(frame[5..7].try_into().unwrap()),
                    &frame[11..],
                )
            };
            let crc = u32::from_le_bytes(if kind == 1 || kind == 2 {
                frame[9..13].try_into().unwrap()
            } else {
                frame[7..11].try_into().unwrap()
            });
            let calc = crypto::crc32(payload);
            println!(
                "[{tag}] recv type={kind} flags={flags:#04x} seq={seq} rpc={rpc} msg={msg} payload={} crc={crc:08x} calc={calc:08x}{}",
                payload.len(),
                if crc != calc { " CRC-MISMATCH" } else { "" },
            );
            let encrypted = msg != 111 && msg != 112 && self.aes_key.is_some();
            let result: Result<Vec<u8>, String> = if flags & 0x10 != 0 {
                let raw_size = u32::from_le_bytes(payload[..4].try_into().unwrap());
                let body = &payload[4..];
                let dec = if encrypted {
                    let key = self.aes_key.unwrap();
                    crypto::aes_decrypt_payload(&key, body, seq).ok_or("decrypt failed".to_string())
                } else {
                    Ok(body.to_vec())
                };
                dec.map(|dec| {
                    let mut decoder = flate2::read::ZlibDecoder::new(dec.as_slice());
                    let mut plain = Vec::new();
                    decoder.read_to_end(&mut plain).unwrap();
                    assert_eq!(plain.len() as u32, raw_size, "zlib size");
                    plain
                })
            } else if encrypted {
                let key = self.aes_key.unwrap();
                crypto::aes_decrypt_payload(&key, payload, seq).ok_or("decrypt failed".to_string())
            } else {
                Ok(payload.to_vec())
            };
            match result {
                Ok(plain) => {
                    if rpc != 0 || kind == 2 {
                        return plain;
                    }
                }
                Err(error) => {
                    println!(
                        "[{tag}] DECRYPT FAIL msg={msg} seq={seq}: {error}; raw head={}",
                        hex(&frame[..frame.len().min(64)])
                    );
                }
            }
        }
    }

    fn read_frame(&mut self) -> Vec<u8> {
        while self.buf.len() < 3 {
            self.fill();
        }
        let total = u32::from_le_bytes([self.buf[0], self.buf[1], self.buf[2], 0]) as usize;
        while self.buf.len() < 3 + total {
            self.fill();
        }
        let frame = self.buf[3..3 + total].to_vec();
        self.buf.drain(..3 + total);
        frame
    }

    fn fill(&mut self) {
        let mut chunk = [0u8; 65536];
        let read = self.stream.read(&mut chunk).expect("read");
        assert!(read > 0, "closed");
        self.buf.extend_from_slice(&chunk[..read]);
    }
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
