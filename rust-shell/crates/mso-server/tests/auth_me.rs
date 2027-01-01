//! `GET /api/auth/me`: Rust answers what it can check and passes the rest to Bun.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::Arc;

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use http_body_util::BodyExt;
use mso_server::{app, config::RuntimeInfo, fixture::materialize, sys::BunOrigin};
use mso_session::SessionSource;
use mso_shell_core::{origin::parse_loopback_origin, ownership::AUTH_ME};
use tower::ServiceExt;

const SIGNED_OUT: &str =
    r#"{"authenticated":false,"deviceId":null,"deviceLabel":null,"role":null}"#;

async fn call(bun: BunOrigin, sessions: SessionSource, cookie: &str) -> (StatusCode, bool, String) {
    read(AUTH_ME, bun, sessions, cookie).await
}

async fn read(
    target: &str,
    bun: BunOrigin,
    sessions: SessionSource,
    cookie: &str,
) -> (StatusCode, bool, String) {
    let request = Request::builder()
        .uri(target)
        .header(header::HOST, "localhost")
        .header(header::COOKIE, cookie)
        .body(Body::empty())
        .unwrap();
    let runtime = Arc::new(RuntimeInfo::from_lookup(|_| None));
    let response = app(runtime, bun, Arc::new(sessions))
        .oneshot(request)
        .await
        .unwrap();
    let native = response.headers().contains_key("x-mso-native-handler");
    let status = response.status();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, native, String::from_utf8(body.to_vec()).unwrap())
}

fn sessions(state: &Path) -> SessionSource {
    SessionSource::new(state, None, |name| {
        (name == "OS_SESSION_SECRET").then(|| "fixture-session-secret-for-axum-tests".to_owned())
    })
}

#[tokio::test]
async fn answers_or_asks_bun() {
    let home = std::env::temp_dir().join(format!("mso-server-auth-me-{}", std::process::id()));
    materialize(&home).unwrap();
    let state = home.join(".mso");

    let (status, native, body) = call(None, sessions(&state), "theme=dark").await;
    assert_eq!(
        (status, native, body.as_str()),
        (StatusCode::OK, true, SIGNED_OUT)
    );

    // A signature it cannot verify goes to Bun with the cookie, and Bun's answer comes back.
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let served = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut buffer = [0u8; 4096];
        let read = stream.read(&mut buffer).unwrap();
        stream
            .write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"from\":\"bun\"}",
            )
            .unwrap();
        String::from_utf8(buffer[..read].to_vec()).unwrap()
    });
    let bun = Some(parse_loopback_origin(&origin).unwrap());
    let (status, native, body) = call(bun, sessions(&state), "session=a.b").await;
    assert_eq!(
        (status, native, body.as_str()),
        (StatusCode::OK, false, r#"{"from":"bun"}"#)
    );
    let seen = served.join().unwrap();
    assert!(seen.starts_with("GET /api/auth/me HTTP/1.1\r\n"));
    assert!(seen.contains("Cookie: session=a.b\r\n"));

    let (status, native, _) = call(None, sessions(&state), "session=a.b").await;
    assert_eq!((status, native), (StatusCode::BAD_GATEWAY, false));
    std::fs::remove_dir_all(home).unwrap();
}

#[tokio::test]
async fn app_read_never_grants_an_uncertain_session() {
    let home = std::env::temp_dir().join(format!("mso-server-apps-{}", std::process::id()));
    materialize(&home).unwrap();
    let state = home.join(".mso");
    let path = "/api/v1/apps";
    let (status, native, body) = read(path, None, sessions(&state), "theme=dark").await;
    assert_eq!(
        (status, native, body.as_str()),
        (
            StatusCode::UNAUTHORIZED,
            true,
            r#"{"error":"unauthorized"}"#
        )
    );
    let (status, native, _) = read(path, None, sessions(&state), "session=a.b").await;
    assert_eq!((status, native), (StatusCode::BAD_GATEWAY, false));
    let (status, native, body) = read("/api/v1/app-catalog", None, sessions(&state), "").await;
    assert_eq!((status, native), (StatusCode::UNAUTHORIZED, true));
    assert_eq!(body, r#"{"error":"unauthorized"}"#);
    let (status, native, _) =
        read("/api/v1/app-catalog", None, sessions(&state), "session=a.b").await;
    assert_eq!((status, native), (StatusCode::BAD_GATEWAY, false));
    std::fs::remove_dir_all(home).unwrap();
}
