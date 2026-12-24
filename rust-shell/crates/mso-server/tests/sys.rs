//! The host metrics routes: Bun decides who may read, Rust answers.

use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::Path;
use std::sync::Arc;

use axum::{
    body::Body,
    http::{header, Method, Request, StatusCode},
};
use http_body_util::BodyExt;
use mso_server::{app, config::RuntimeInfo, sys::BunOrigin};
use mso_session::SessionSource;
use mso_shell_core::{
    origin::parse_loopback_origin,
    sys_api::{PROCESSES, STATS},
};
use serde_json::{json, Value};
use tower::ServiceExt;

/// A stand-in for Bun's `/api/auth/me` that gives one reply and returns what it was asked.
fn bun(reply: String) -> (BunOrigin, std::thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let served = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut seen = Vec::new();
        let mut buffer = [0u8; 1024];
        while !seen.ends_with(b"\r\n\r\n") {
            let read = stream.read(&mut buffer).unwrap();
            seen.extend_from_slice(&buffer[..read]);
        }
        stream.write_all(reply.as_bytes()).unwrap();
        String::from_utf8(seen).unwrap()
    });
    (Some(parse_loopback_origin(&origin).unwrap()), served)
}

async fn call(
    bun: BunOrigin,
    method: Method,
    path: &str,
    cookie: Option<&str>,
) -> (StatusCode, String, Value) {
    let mut request = Request::builder().method(method).uri(path);
    if let Some(cookie) = cookie {
        request = request.header(header::COOKIE, cookie);
    }
    let runtime = Arc::new(RuntimeInfo::from_lookup(|_| None));
    let sessions = SessionSource::new(Path::new("/nonexistent"), None, |_| None);
    let response = app(runtime, bun, Arc::new(sessions))
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    let handler = response.headers().get("x-mso-native-handler");
    let handler = handler
        .map_or("", |value| value.to_str().unwrap())
        .to_owned();
    let status = response.status();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, handler, serde_json::from_slice(&body).unwrap())
}

#[tokio::test]
async fn refuses_without_asking_bun() {
    for path in [STATS, PROCESSES] {
        for cookie in [
            None,
            Some("theme=dark"),
            Some("session="),
            Some("__Host-session= "),
        ] {
            let (status, handler, body) = call(None, Method::GET, path, cookie).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED, "{cookie:?}");
            assert_eq!(
                (handler.as_str(), body),
                ("", json!({ "error": "unauthorized" }))
            );
        }
        for method in [Method::POST, Method::PUT, Method::DELETE] {
            let (status, _, body) = call(None, method, path, Some("session=fixture")).await;
            assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
            assert_eq!(body, json!({ "error": "method_not_allowed" }));
        }
    }
}

#[tokio::test]
async fn passes_on_a_refusal_from_bun() {
    for (line, expected) in [("401 Unauthorized", 401), ("403 Forbidden", 403)] {
        let (origin, served) = bun(format!("HTTP/1.1 {line}\r\n\r\n"));
        let (status, handler, _) = call(origin, Method::GET, STATS, Some("session=fixture")).await;
        assert_eq!((status.as_u16(), handler.as_str()), (expected, ""));
        assert!(served
            .join()
            .unwrap()
            .contains("Cookie: session=fixture\r\n"));
    }
}

#[tokio::test]
async fn stays_closed_when_bun_gives_no_clear_answer() {
    let approval_for_another_route =
        format!("HTTP/1.1 204 No Content\r\nX-MSO-Native-Authorized: {PROCESSES}\r\n\r\n");
    for reply in [
        approval_for_another_route,
        "HTTP/1.1 200 OK\r\n\r\n{\"authenticated\":true}".to_owned(),
        "HTTP/1.1 500 Internal Server Error\r\n\r\n".to_owned(),
        String::new(),
    ] {
        let (origin, served) = bun(reply);
        let (status, _, body) = call(origin, Method::GET, STATS, Some("session=fixture")).await;
        assert_eq!(status, StatusCode::SERVICE_UNAVAILABLE);
        assert_eq!(body, json!({ "error": "native_auth_unavailable" }));
        served.join().unwrap();
    }
}

#[cfg(target_os = "linux")]
#[tokio::test]
async fn answers_an_approved_session() {
    for (path, expected) in [(STATS, "sys_metrics"), (PROCESSES, "sys_procs")] {
        let (origin, served) = bun(format!(
            "HTTP/1.1 204 No Content\r\nX-MSO-Native-Authorized: {path}\r\n\r\n"
        ));
        let (status, handler, body) =
            call(origin, Method::GET, path, Some("__Host-session=fixture")).await;
        assert_eq!((status, handler.as_str()), (StatusCode::OK, expected));
        assert!(served
            .join()
            .unwrap()
            .contains(&format!("X-MSO-Native-Route: {path}\r\n")));
        if path == STATS {
            assert!(body["mem"]["total"].as_u64().unwrap() > 0);
        } else {
            assert!(!body.as_array().unwrap().is_empty());
        }
    }
}
