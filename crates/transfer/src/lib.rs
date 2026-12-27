use anyhow::{Result, ensure};
use axum::{
    Router,
    body::{Body, to_bytes},
    extract::{Request, State},
    http::{Method, StatusCode},
    response::Response,
};
use serde_json::{Value, json};
use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};
use subtle::ConstantTimeEq;
use tokio::{net::TcpListener, sync::Notify};

pub struct Session {
    host: String,
    website: String,
    key: String,
    id: String,
    envelope: Vec<u8>,
    consumed: AtomicBool,
    done: Notify,
}
pub const WEBSITE: &str = "https://wu.songe.li";
pub async fn start(payload: Value) -> Result<(String, Arc<Session>)> {
    start_for(WEBSITE, payload).await
}
pub async fn start_for(website: &str, payload: Value) -> Result<(String, Arc<Session>)> {
    let parsed = url::Url::parse(website)?;
    ensure!(
        parsed.scheme() == "https"
            || (parsed.scheme() == "http"
                && matches!(parsed.host_str(), Some("127.0.0.1" | "localhost"))),
        "remote HTTP rejected"
    );
    let website = parsed.origin().ascii_serialization();
    let listener = TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0)).await?;
    let host = listener.local_addr()?.to_string();
    let key = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let id = uuid::Uuid::new_v4().simple().to_string();
    let envelope = serde_json::to_vec(
        &json!({"version":1,"transferId":id,"expiresAt":"9999-12-31T23:59:59.9999999+00:00","payload":payload}),
    )?;
    ensure!(envelope.len() <= 32 * 1024 * 1024, "export exceeds 32 MB");
    let url = format!(
        "{website}/achievement#handoff=v1&port={}&key={key}",
        listener.local_addr()?.port()
    );
    let session = Arc::new(Session {
        host,
        website,
        key,
        id,
        envelope,
        consumed: AtomicBool::new(false),
        done: Notify::new(),
    });
    let lifetime = session.clone();
    tokio::spawn(async move {
        let router = Router::new().fallback(handle).with_state(lifetime.clone());
        let _ = axum::serve(listener, router)
            .with_graceful_shutdown(async move { lifetime.done.notified().await })
            .await;
    });
    Ok((url, session))
}
impl Session {
    pub fn received(&self) -> bool {
        self.consumed.load(Ordering::Acquire)
    }
    pub fn stop(&self) {
        self.done.notify_one();
    }
}
async fn handle(State(session): State<Arc<Session>>, request: Request) -> Response {
    let headers = request.headers();
    let get = |key: &str| headers.get(key).and_then(|v| v.to_str().ok()).unwrap_or("");
    let allowed = get("origin") == session.website && get("host") == session.host;
    let reply = |status, data: Vec<u8>| {
        let mut response = Response::builder()
            .status(status)
            .header("Cache-Control", "no-store")
            .header("Referrer-Policy", "no-referrer");
        if allowed {
            response = response
                .header("Access-Control-Allow-Origin", &session.website)
                .header("Vary", "Origin")
                .header(
                    "Access-Control-Allow-Headers",
                    "Authorization, Content-Type",
                )
                .header("Access-Control-Allow-Methods", "GET, POST");
        }
        response
            .header("Content-Type", "application/json")
            .body(Body::from(data))
            .unwrap()
    };
    if !allowed {
        return reply(StatusCode::FORBIDDEN, vec![]);
    }
    let path = request.uri().path();
    if path != "/v1/export" && path != "/v1/ack" {
        return reply(StatusCode::NOT_FOUND, vec![]);
    }
    if request.method() == Method::OPTIONS {
        let expected = if path == "/v1/export" { "GET" } else { "POST" };
        let valid = get("access-control-request-method") == expected
            && get("access-control-request-headers")
                .split(',')
                .map(str::trim)
                .all(|h| {
                    h.is_empty()
                        || h.eq_ignore_ascii_case("authorization")
                        || h.eq_ignore_ascii_case("content-type")
                });
        return reply(
            if valid {
                StatusCode::NO_CONTENT
            } else {
                StatusCode::FORBIDDEN
            },
            vec![],
        );
    }
    let supplied = get("authorization").strip_prefix("Bearer ").unwrap_or("");
    if !bool::from(supplied.as_bytes().ct_eq(session.key.as_bytes())) {
        return reply(StatusCode::UNAUTHORIZED, vec![]);
    }
    if session.received() {
        return reply(StatusCode::GONE, vec![]);
    }
    if path == "/v1/export" && request.method() == Method::GET {
        return reply(StatusCode::OK, session.envelope.clone());
    }
    if path != "/v1/ack" || request.method() != Method::POST {
        return reply(StatusCode::METHOD_NOT_ALLOWED, vec![]);
    }
    if !get("content-type")
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .eq_ignore_ascii_case("application/json")
    {
        return reply(StatusCode::UNSUPPORTED_MEDIA_TYPE, vec![]);
    }
    let bytes = match to_bytes(request.into_body(), 1024).await {
        Ok(bytes) => bytes,
        Err(_) => return reply(StatusCode::PAYLOAD_TOO_LARGE, vec![]),
    };
    if !serde_json::from_slice::<Value>(&bytes).is_ok_and(|v| v["transferId"] == session.id) {
        return reply(StatusCode::BAD_REQUEST, vec![]);
    }
    if session.consumed.swap(true, Ordering::AcqRel) {
        return reply(StatusCode::GONE, vec![]);
    }
    reply(StatusCode::NO_CONTENT, vec![])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn transfer_requires_origin_key_and_matching_ack() {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async {
                let session = Arc::new(Session {
                    host: "127.0.0.1:4321".into(),
                    website: WEBSITE.into(),
                    key: "secret".into(),
                    id: "test-id".into(),
                    envelope: b"{}".to_vec(),
                    consumed: AtomicBool::new(false),
                    done: Notify::new(),
                });
                let request = |path, origin, key, body: &str| {
                    Request::builder()
                        .uri(path)
                        .method(if path == "/v1/ack" { "POST" } else { "GET" })
                        .header("origin", origin)
                        .header("host", "127.0.0.1:4321")
                        .header("authorization", key)
                        .header("content-type", "application/json")
                        .body(Body::from(body.to_owned()))
                        .unwrap()
                };
                for (path, origin, key, body, status) in [
                    (
                        "/v1/export",
                        "https://other.example",
                        "Bearer secret",
                        "",
                        403,
                    ),
                    ("/v1/export", WEBSITE, "Bearer wrong", "", 401),
                    ("/v1/export", WEBSITE, "Bearer secret", "", 200),
                    (
                        "/v1/ack",
                        WEBSITE,
                        "Bearer secret",
                        "{\"transferId\":\"wrong\"}",
                        400,
                    ),
                    (
                        "/v1/ack",
                        WEBSITE,
                        "Bearer secret",
                        "{\"transferId\":\"test-id\"}",
                        204,
                    ),
                    ("/v1/export", WEBSITE, "Bearer secret", "", 410),
                ] {
                    assert_eq!(
                        handle(State(session.clone()), request(path, origin, key, body))
                            .await
                            .status()
                            .as_u16(),
                        status
                    );
                }
            });
    }
}

#[cfg(test)]
mod http_tests {
    use super::*;
    #[test]
    fn real_http_protocol_and_cancellation() {
        tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .unwrap()
            .block_on(async {
                let origin = "http://127.0.0.1:14231";
                let payload = json!({"schemaVersion":3,"count":2,"uid":"10001"});
                let (ticket, session) = start_for(origin, payload.clone()).await.unwrap();
                assert_eq!(url::Url::parse(&ticket).unwrap().path(), "/achievement");
                let query = url::Url::parse(&format!(
                    "http://localhost/?{}",
                    ticket.split('#').nth(1).unwrap()
                ))
                .unwrap();
                let values: std::collections::HashMap<_, _> =
                    query.query_pairs().into_owned().collect();
                let base = format!("http://127.0.0.1:{}/v1", values["port"]);
                let client = reqwest::Client::builder().no_proxy().build().unwrap();
                let get = |path: &str| {
                    client
                        .get(format!("{base}/{path}"))
                        .header("origin", origin)
                        .bearer_auth(&values["key"])
                };
                assert_eq!(
                    client
                        .get(format!("{base}/export"))
                        .send()
                        .await
                        .unwrap()
                        .status(),
                    403
                );
                assert_eq!(
                    client
                        .get(format!("{base}/export"))
                        .header("origin", "https://foreign.example")
                        .bearer_auth(&values["key"])
                        .send()
                        .await
                        .unwrap()
                        .status(),
                    403
                );
                assert_eq!(
                    get("export")
                        .header("host", "foreign.example")
                        .send()
                        .await
                        .unwrap()
                        .status(),
                    403
                );
                assert_eq!(
                    client
                        .get(format!("{base}/export"))
                        .header("origin", origin)
                        .bearer_auth("wrong")
                        .send()
                        .await
                        .unwrap()
                        .status(),
                    401
                );
                assert_eq!(get("files").send().await.unwrap().status(), 404);
                let response = client
                    .request(reqwest::Method::OPTIONS, format!("{base}/export"))
                    .header("origin", origin)
                    .header("access-control-request-method", "GET")
                    .header("access-control-request-headers", "authorization")
                    .send()
                    .await
                    .unwrap();
                assert_eq!(response.status(), 204);
                let response = get("export").send().await.unwrap();
                assert_eq!(response.headers()["cache-control"], "no-store");
                let envelope: Value = response.json().await.unwrap();
                assert_eq!(envelope["payload"], payload);
                assert_eq!(envelope["expiresAt"], "9999-12-31T23:59:59.9999999+00:00");
                for (body, status) in [
                    ("[]".to_owned(), 400),
                    ("{".to_owned(), 400),
                    ("x".repeat(1025), 413),
                    (r#"{"transferId":"wrong"}"#.to_owned(), 400),
                ] {
                    let response = client
                        .post(format!("{base}/ack"))
                        .header("origin", origin)
                        .bearer_auth(&values["key"])
                        .header("content-type", "application/json")
                        .body(body)
                        .send()
                        .await
                        .unwrap();
                    assert_eq!(response.status(), status);
                    assert!(!session.received());
                }
                assert_eq!(get("export").send().await.unwrap().status(), 200);
                let response = client
                    .post(format!("{base}/ack"))
                    .header("origin", origin)
                    .bearer_auth(&values["key"])
                    .json(&json!({"transferId":envelope["transferId"]}))
                    .send()
                    .await
                    .unwrap();
                assert_eq!(response.status(), 204);
                assert!(session.received());
                session.stop();
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                assert!(get("export").send().await.is_err());
                let (_, cancelled) = start_for(origin, json!({})).await.unwrap();
                assert!(!cancelled.received());
                cancelled.stop();
                assert!(
                    start_for("http://foreign.example", json!({}))
                        .await
                        .is_err()
                );
            });
    }
}
