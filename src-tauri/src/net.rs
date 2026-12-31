use anyhow::{Context, Result, ensure};
use std::{
    fs,
    io::{Read, Write},
    path::{Component, Path, PathBuf},
    sync::atomic::{AtomicBool, Ordering},
    time::Duration,
};

pub fn relative(root: &Path, name: &str) -> Result<PathBuf> {
    ensure!(
        !name.is_empty() && !name.contains(['\\', ':']) && !name.starts_with('/'),
        "invalid resource path"
    );
    let path = Path::new(name);
    ensure!(
        path.components().all(|c| matches!(c, Component::Normal(_))),
        "invalid resource path"
    );
    Ok(root.join(path))
}
pub fn check(cancel: &AtomicBool) -> Result<()> {
    ensure!(!cancel.load(Ordering::Relaxed), "cancelled");
    Ok(())
}
pub fn client() -> Result<reqwest::blocking::Client> {
    Ok(client_builder().build()?)
}
fn client_builder() -> reqwest::blocking::ClientBuilder {
    reqwest::blocking::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(900))
        .user_agent("WwBox")
}
pub fn bytes(url: &str, limit: u64) -> Result<Vec<u8>> {
    let response = client()?
        .get(url)
        .timeout(Duration::from_secs(30))
        .send()
        .context("send HTTP request")?
        .error_for_status()
        .context("HTTP response status")?;
    read_response(response, limit)
}
fn read_response(response: reqwest::blocking::Response, limit: u64) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut data)
        .context("decode HTTP response body")?;
    ensure!(data.len() as u64 <= limit, "response too large");
    Ok(data)
}
pub fn download_package(
    url: &str,
    destination: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(u64, Option<u64>),
) -> Result<()> {
    check(cancel)?;
    let response = client()?
        .get(url)
        .send()
        .context("send download request")?
        .error_for_status()
        .context("download HTTP status")?;
    save_package(response, destination, cancel, progress)
}

fn save_package(
    mut response: reqwest::blocking::Response,
    destination: &Path,
    cancel: &AtomicBool,
    progress: impl Fn(u64, Option<u64>),
) -> Result<()> {
    const LIMIT: u64 = 1024 * 1024 * 1024;
    let total = response.content_length();
    ensure!(total.is_none_or(|size| size <= LIMIT), "package too large");
    fs::create_dir_all(destination.parent().context("download directory")?)?;
    let mut output = fs::File::create(destination)?;
    let mut buffer = [0u8; 128 * 1024];
    let mut received = 0;
    progress(0, total);
    loop {
        check(cancel)?;
        let count = response
            .read(&mut buffer)
            .context("decode download response body")?;
        if count == 0 {
            break;
        }
        received += count as u64;
        ensure!(received <= LIMIT, "package too large");
        output.write_all(&buffer[..count])?;
        progress(received, total);
    }
    ensure!(
        total.is_none_or(|size| received == size),
        "incomplete download"
    );
    output.sync_all()?;
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    fn compressed_response(encoding: &str, body: &[u8]) -> reqwest::blocking::Response {
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Encoding: {encoding}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
            body.len()
        );
        let body = body.to_vec();
        let server = std::thread::spawn(move || {
            let (mut socket, _) = listener.accept().unwrap();
            socket
                .set_read_timeout(Some(Duration::from_secs(5)))
                .unwrap();
            let mut request = Vec::new();
            while !request.ends_with(b"\r\n\r\n") {
                let mut byte = [0];
                socket.read_exact(&mut byte).unwrap();
                request.push(byte[0]);
            }
            socket.write_all(header.as_bytes()).unwrap();
            socket.write_all(&body).unwrap();
        });
        let response = client_builder()
            .https_only(false)
            .no_proxy()
            .build()
            .unwrap()
            .get(format!("http://{address}/index.json"))
            .send()
            .unwrap();
        server.join().unwrap();
        response
    }

    #[test]
    fn decodes_all_supported_http_encodings_and_limits_decoded_size() {
        let fixtures: [(&str, &[u8]); 4] = [
            ("gzip", include_bytes!("../test-data/http/gzip.bin")),
            ("br", include_bytes!("../test-data/http/br.bin")),
            ("deflate", include_bytes!("../test-data/http/deflate.bin")),
            ("zstd", include_bytes!("../test-data/http/zstd.bin")),
        ];
        for (encoding, bytes) in fixtures {
            let decoded = read_response(compressed_response(encoding, bytes), 1024).unwrap();
            assert_eq!(
                decoded, br#"{"status":"ok","message":"SDK compression test"}"#,
                "{encoding}"
            );
            let error = read_response(compressed_response(encoding, bytes), 8).unwrap_err();
            assert!(
                error.to_string().contains("response too large"),
                "{encoding}: {error:#}"
            );
        }
    }

    #[test]
    fn package_get_progress_supports_known_and_unknown_lengths() {
        use std::cell::RefCell;
        for chunked in [false, true] {
            let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let address = listener.local_addr().unwrap();
            let server = std::thread::spawn(move || {
                let (mut socket, _) = listener.accept().unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    let mut byte = [0];
                    socket.read_exact(&mut byte).unwrap();
                    request.push(byte[0]);
                }
                assert!(request.starts_with(b"GET /package.tgz "));
                let response = if chunked {
                    "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n5\r\nhello\r\n0\r\n\r\n"
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 5\r\nConnection: close\r\n\r\nhello"
                };
                socket.write_all(response.as_bytes()).unwrap();
            });
            let response = client_builder()
                .https_only(false)
                .no_proxy()
                .build()
                .unwrap()
                .get(format!("http://{address}/package.tgz"))
                .send()
                .unwrap();
            let destination = std::env::temp_dir().join(format!("{}.tgz", uuid::Uuid::new_v4()));
            let events = RefCell::new(Vec::new());
            save_package(
                response,
                &destination,
                &AtomicBool::new(false),
                |received, total| events.borrow_mut().push((received, total)),
            )
            .unwrap();
            let expected = if chunked { None } else { Some(5) };
            assert_eq!(events.borrow().first(), Some(&(0, expected)));
            assert_eq!(events.borrow().last(), Some(&(5, expected)));
            assert_eq!(fs::read(&destination).unwrap(), b"hello");
            fs::remove_file(destination).unwrap();
            server.join().unwrap();
        }
    }
    #[test]
    fn rejects_paths_outside_package() {
        for name in [
            "../x",
            "/x",
            "C:/x",
            "assets\\..\\x",
            "a/../../x",
            "a:stream",
        ] {
            assert!(relative(Path::new("root"), name).is_err());
        }
        assert_eq!(
            relative(Path::new("root"), "assets/app.js").unwrap(),
            Path::new("root/assets/app.js")
        );
    }
}
