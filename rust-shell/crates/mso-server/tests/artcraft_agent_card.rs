//! Route-level checks for the standalone ArtCraft reads and A2A agent card.

use std::{
    fs,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use http_body_util::BodyExt;
use mso_server::{app, config::RuntimeInfo, fixture::materialize};
use mso_session::SessionSource;
use ring::hmac;
use serde_json::json;
use tower::ServiceExt;

const SECRET: &str = "fixture-session-secret-for-the-shadow-comparison";

async fn env_lock() -> tokio::sync::MutexGuard<'static, ()> {
    static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    LOCK.lock().await
}

fn scratch(name: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("mso-{name}-{}-{nanos}", std::process::id()))
}

fn mode(path: &Path, bits: u32) {
    fs::set_permissions(path, fs::Permissions::from_mode(bits)).unwrap();
}

fn write_private(path: &Path, bytes: &[u8]) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
        mode(parent, 0o700);
    }
    fs::write(path, bytes).unwrap();
    mode(path, 0o600);
}

fn signed_cookie(id: u8) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    signed_cookie_at(id, now - 1000, now + 3_600_000)
}

fn signed_cookie_at(id: u8, issued_at: u64, expires_at: u64) -> String {
    let payload = json!({
        "issued_at": issued_at,
        "expires_at": expires_at,
        "device_id": format!("f1c70000-0000-4000-8000-00000000000{id}"),
        "cookie_scope": "host",
        "cookie_epoch": "fixture-epoch-0000",
    });
    let encoded = URL_SAFE_NO_PAD.encode(payload.to_string());
    let key = hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("__Host-session={encoded}.{signature}")
}

fn wrong_secret_cookie() -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as u64;
    let payload = json!({
        "issued_at": now - 1000,
        "expires_at": now + 3_600_000,
        "device_id": "f1c70000-0000-4000-8000-000000000001",
        "cookie_scope": "host",
        "cookie_epoch": "fixture-epoch-0000",
    });
    let encoded = URL_SAFE_NO_PAD.encode(payload.to_string());
    let key = hmac::Key::new(hmac::HMAC_SHA256, b"another-fixture-secret-for-tests");
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("__Host-session={encoded}.{signature}")
}

fn setup_env(home: &Path, artcraft: &Path) {
    std::env::set_var("HOME", home);
    std::env::remove_var("MSO_HOME");
    std::env::set_var("OS_SESSION_SECRET", SECRET);
    std::env::set_var("OS_PUBLIC_ORIGIN", "https://mso.example.com");
    std::env::set_var("NEXT_PUBLIC_OS_DEMO", "0");
    std::env::set_var("MSO_ARTCRAFT_DIR", artcraft);
    std::env::remove_var("OS_A2A_INBOUND_ENABLED");
    std::env::remove_var("OS_A2A_ALLOW_LOOPBACK");
    std::env::remove_var("OS_A2A_LOOPBACK_ORIGIN");
    std::env::remove_var("OS_PUBLIC_ORIGIN");
    std::env::set_var("OS_PUBLIC_ORIGIN", "https://mso.example.com");
    std::env::set_var("MSO_SERVER_PORT", "45999");
    std::env::remove_var("OS_AGENT_SESSIONS_DIR");
    std::env::remove_var("MSO_BUN_ORIGIN");
}

fn router(home: &Path) -> axum::Router {
    let sessions = Arc::new(SessionSource::new(&home.join(".mso"), None, |name| {
        std::env::var(name).ok()
    }));
    let runtime = Arc::new(RuntimeInfo::from_lookup(|name| std::env::var(name).ok()));
    app(runtime, None, sessions)
}

async fn call(
    router: &axum::Router,
    method: &str,
    target: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, axum::http::HeaderMap, Vec<u8>) {
    let mut builder = Request::builder()
        .method(method)
        .uri(target)
        .header(header::HOST, "mso.example.com");
    for (name, value) in headers {
        builder = builder.header(*name, *value);
    }
    let response = router
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = response.into_body().collect().await.unwrap().to_bytes();
    (status, headers, body.to_vec())
}

fn hash24(value: &str) -> String {
    let digest = ring::digest::digest(&ring::digest::SHA256, value.as_bytes());
    digest.as_ref()[..12]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect()
}

fn setup_artcraft(home: &Path) -> PathBuf {
    let root = home.join(".mso/artcraft");
    for dir in [
        "",
        "downloads",
        "apps",
        "state",
        "queue",
        "cache",
        "staging",
        "revisions",
    ] {
        let path = if dir.is_empty() {
            root.clone()
        } else {
            root.join(dir)
        };
        fs::create_dir_all(&path).unwrap();
        mode(&path, 0o700);
    }
    write_private(
        &root.join("state/install-state.json"),
        json!({
            "apps": {
                "photocraft": { "appId": "photocraft", "stage": "runnable" }
            }
        })
        .to_string()
        .as_bytes(),
    );
    write_private(
        &root.join("state/jobs.json"),
        json!({
            "jobs": {
                "ac_1": {
                    "id": "ac_1", "tenantId": "t1", "projectId": "p1",
                    "createdAt": "2026-01-01T00:00:00.000Z"
                }
            }
        })
        .to_string()
        .as_bytes(),
    );
    let key = "a".repeat(32);
    let dir = root
        .join("cache")
        .join(hash24("default-tenant"))
        .join(hash24("default-project"))
        .join(&key);
    fs::create_dir_all(&dir).unwrap();
    mode(&dir, 0o700);
    write_private(&dir.join("out.svg"), b"<svg/>");
    write_private(&dir.join("note.txt"), b"note");
    write_private(
        &dir.join("preview.json"),
        json!({
            "cacheKey": key,
            "tenantId": "default-tenant",
            "projectId": "default-project",
            "artifacts": [
                { "fileName": "out.svg", "mimeType": "image/svg+xml" },
                { "fileName": "note.txt", "mimeType": "text/plain" }
            ]
        })
        .to_string()
        .as_bytes(),
    );
    root
}

#[tokio::test]
async fn artcraft_routes_enforce_roles_params_methods_and_symlinks() {
    let _guard = env_lock().await;
    let home = scratch("artcraft-routes");
    fs::create_dir_all(&home).unwrap();
    materialize(&home).unwrap();
    let root = setup_artcraft(&home);
    setup_env(&home, &root);
    let app = router(&home);
    let viewer = signed_cookie(3);
    let operator = signed_cookie(2);
    let owner = signed_cookie(1);

    let (status, _, body) = call(&app, "GET", "/api/v1/artcraft", &[]).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, br#"{"error":"unauthorized"}"#);
    for cookie in [&viewer, &operator, &owner] {
        let (status, headers, body) =
            call(&app, "GET", "/api/v1/artcraft", &[("cookie", cookie)]).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(headers[header::CONTENT_TYPE], "application/json");
        assert!(String::from_utf8_lossy(&body).contains("\"totalApps\":20"));
    }
    let (status, _, _) = call(
        &app,
        "GET",
        "/api/v1/artcraft",
        &[("cookie", &signed_cookie_at(1, 1, 2))],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, _) = call(
        &app,
        "GET",
        "/api/v1/artcraft",
        &[("cookie", &signed_cookie(4))],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft",
        &[("cookie", &wrong_secret_cookie())],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_GATEWAY);
    assert!(body.is_empty());

    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft?priority=p0&q=photo&format=.PNG",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&body).contains("\"photocraft\""));
    assert!(!String::from_utf8_lossy(&body).contains("\"vectorcraft\""));

    let (status, _, _) = call(&app, "GET", "/api/v1/artcraft/jobs", &[("cookie", &viewer)]).await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, _) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, _) = call(&app, "GET", "/api/v1/artcraft/jobs/", &[("cookie", &owner)]).await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/ac_1",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(String::from_utf8_lossy(&body).contains("\"ac_1\""));
    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/__proto__",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"{}");
    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/constructor",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert!(body.is_empty());
    let (status, _, _) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/%61c_1",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    let (status, _, _) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/%61c_1",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft/jobs/%ZZ",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body, br#"{"error":"malformed_path"}"#);

    let key = "a".repeat(32);
    let artifact = format!("/api/v1/artcraft/preview/artifact?key={key}&file=out.svg");
    let (status, headers, body) = call(&app, "GET", &artifact, &[("cookie", &viewer)]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers[header::CONTENT_TYPE], "image/svg+xml");
    assert_eq!(headers[header::CACHE_CONTROL], "private, max-age=300");
    assert_eq!(headers[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
    assert_eq!(headers[header::CONTENT_SECURITY_POLICY], "sandbox");
    assert_eq!(headers[header::CONTENT_LENGTH], "6");
    assert_eq!(body, b"<svg/>");

    let text = format!("/api/v1/artcraft/preview/artifact?key={key}&file=note.txt");
    let (status, headers, _) = call(&app, "GET", &text, &[("cookie", &viewer)]).await;
    assert_eq!(status, StatusCode::OK);
    assert!(headers.get(header::CONTENT_SECURITY_POLICY).is_none());
    let (status, _, body) = call(
        &app,
        "GET",
        "/api/v1/artcraft/preview/artifact",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body, br#"{"error":"key and file are required"}"#);
    let (status, _, body) = call(
        &app,
        "GET",
        &format!("/api/v1/artcraft/preview/artifact?key={key}&file=out.svg&tenantId=.."),
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body, br#"{"error":"Invalid tenantId: \"..\""}"#);
    let (status, _, _) = call(
        &app,
        "GET",
        &format!("/api/v1/artcraft/preview/artifact?key={key}&file=../out.svg"),
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);

    let cache_dir = root
        .join("cache")
        .join(hash24("default-tenant"))
        .join(hash24("default-project"))
        .join(&key);
    fs::rename(cache_dir.join("out.svg"), cache_dir.join("real.svg")).unwrap();
    std::os::unix::fs::symlink(cache_dir.join("real.svg"), cache_dir.join("out.svg")).unwrap();
    let (status, _, body) = call(&app, "GET", &artifact, &[("cookie", &viewer)]).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        body,
        br#"{"error":"Symlinked cached artifacts are rejected"}"#
    );

    let bad_mime_key = "b".repeat(32);
    let bad_mime_dir = root
        .join("cache")
        .join(hash24("default-tenant"))
        .join(hash24("default-project"))
        .join(&bad_mime_key);
    fs::create_dir_all(&bad_mime_dir).unwrap();
    mode(&bad_mime_dir, 0o700);
    write_private(&bad_mime_dir.join("out.txt"), b"bad");
    write_private(
        &bad_mime_dir.join("preview.json"),
        json!({
            "cacheKey": bad_mime_key,
            "tenantId": "default-tenant",
            "projectId": "default-project",
            "artifacts": [{
                "fileName": "out.txt",
                "mimeType": "image/svg+xml\r\nX-Injected: 1"
            }]
        })
        .to_string()
        .as_bytes(),
    );
    let (status, headers, body) = call(
        &app,
        "GET",
        &format!("/api/v1/artcraft/preview/artifact?key={bad_mime_key}&file=out.txt"),
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(body, br#"{"error":"artifact read failed"}"#);
    assert_eq!(headers["x-mso-native-handler"], "artcraft");
    assert_eq!(headers[header::CONTENT_TYPE], "application/json");
    assert!(headers.get(header::CONTENT_SECURITY_POLICY).is_none());

    let surrogate_key = "c".repeat(32);
    let surrogate_dir = root
        .join("cache")
        .join(hash24("default-tenant"))
        .join(hash24("default-project"))
        .join(&surrogate_key);
    fs::create_dir_all(&surrogate_dir).unwrap();
    mode(&surrogate_dir, 0o700);
    write_private(&surrogate_dir.join("out.svg"), b"<svg/>");
    let surrogate_preview = format!(
        r#"{{"cacheKey":"{surrogate_key}","tenantId":"default-tenant","projectId":"default-project","artifacts":[{{"fileName":"out.svg","mimeType":"image/svg+xml"}}],"label":"\ud83d"}}"#
    );
    write_private(
        &surrogate_dir.join("preview.json"),
        surrogate_preview.as_bytes(),
    );
    let (status, headers, body) = call(
        &app,
        "GET",
        &format!("/api/v1/artcraft/preview/artifact?key={surrogate_key}&file=out.svg"),
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, b"<svg/>");
    assert_eq!(headers["x-mso-native-handler"], "artcraft");
    assert_eq!(headers[header::CONTENT_TYPE], "image/svg+xml");

    let (status, _headers, _) = call(
        &app,
        "POST",
        "/api/v1/artcraft",
        &[("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    let (status, headers, _) = call(
        &app,
        "POST",
        "/api/v1/artcraft",
        &[("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(headers[header::ALLOW], "GET, HEAD");
    let (status, headers, _) =
        call(&app, "PUT", "/api/v1/artcraft/jobs", &[("cookie", &viewer)]).await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(headers[header::ALLOW], "GET, HEAD, POST");
    let (status, headers, _) = call(
        &app,
        "PUT",
        "/api/v1/artcraft/jobs/ac_1",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(headers[header::ALLOW], "GET, HEAD, DELETE");
    let (status, _, body) = call(
        &app,
        "DELETE",
        "/api/v1/artcraft/jobs/ac_1",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, br#"{"error":"unauthorized"}"#);
    let (status, _, body) = call(&app, "DELETE", "/api/v1/artcraft/jobs/ac_1", &[]).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body, br#"{"error":"cross_origin_blocked"}"#);
    let (status, _, body) = call(
        &app,
        "DELETE",
        "/api/v1/artcraft/jobs/ac_1",
        &[("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, br#"{"error":"unauthorized"}"#);
    let (status, _, body) = call(
        &app,
        "DELETE",
        "/api/v1/artcraft/jobs/ac_1",
        &[("cookie", &viewer), ("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body, br#"{"error":"cross_origin_blocked"}"#);
    let (status, _, body) = call(
        &app,
        "DELETE",
        "/api/v1/artcraft/jobs/%ZZ",
        &[("cookie", &operator)],
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(body, br#"{"error":"malformed_path"}"#);
    let (status, _, body) = call(
        &app,
        "DELETE",
        "/api/v1/artcraft/jobs/ac_1",
        &[("cookie", &operator)],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&body).unwrap()["error"],
        "not_ported"
    );
    let (status, _, body) = call(&app, "POST", "/api/v1/artcraft/jobs", &[]).await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body, br#"{"error":"cross_origin_blocked"}"#);
    let (status, _, body) = call(
        &app,
        "POST",
        "/api/v1/artcraft/jobs",
        &[("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, br#"{"error":"unauthorized"}"#);
    let (status, _, body) = call(
        &app,
        "POST",
        "/api/v1/artcraft/jobs",
        &[("cookie", &viewer)],
    )
    .await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, br#"{"error":"unauthorized"}"#);
    let (status, _, body) = call(
        &app,
        "POST",
        "/api/v1/artcraft/jobs",
        &[("cookie", &operator), ("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    assert_eq!(body, br#"{"error":"cross_origin_blocked"}"#);
    let (status, _, body) = call(
        &app,
        "POST",
        "/api/v1/artcraft/jobs",
        &[("cookie", &operator), ("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&body).unwrap()["error"],
        "not_ported"
    );
    let oversized = vec![b'x'; 1024 * 1024 + 1];
    let request = Request::builder()
        .method("POST")
        .uri("/api/v1/artcraft/jobs")
        .header(header::HOST, "mso.example.com")
        .header("cookie", &owner)
        .header("sec-fetch-site", "same-origin")
        .header(header::CONTENT_LENGTH, oversized.len())
        .body(Body::from(oversized))
        .unwrap();
    let response = app.clone().oneshot(request).await.unwrap();
    assert_eq!(response.status(), StatusCode::PAYLOAD_TOO_LARGE);
    assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
    assert_eq!(response.headers()[header::CONNECTION], "close");

    std::env::set_var("NEXT_PUBLIC_OS_DEMO", "1");
    let (status, _, body) = call(&app, "GET", "/api/v1/artcraft", &[("cookie", &owner)]).await;
    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(body, br#"{"error":"unauthorized"}"#);
    let (status, _, _) = call(
        &app,
        "POST",
        "/api/v1/artcraft",
        &[("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(status, StatusCode::FORBIDDEN);
    std::env::set_var("NEXT_PUBLIC_OS_DEMO", "0");

    fs::remove_dir_all(home).unwrap();
}

#[tokio::test]
async fn agent_card_serves_loopback_card_and_rejects_bad_sessions() {
    let _guard = env_lock().await;
    let home = scratch("agent-card-routes");
    fs::create_dir_all(&home).unwrap();
    materialize(&home).unwrap();
    setup_env(&home, &home.join(".mso/artcraft"));
    std::env::set_var("OS_A2A_INBOUND_ENABLED", "0");
    std::env::set_var("OS_A2A_ALLOW_LOOPBACK", "1");
    std::env::set_var("OS_A2A_LOOPBACK_ORIGIN", "http://127.0.0.1:45999");
    let sessions = home.join(".mso/agent-sessions");
    fs::create_dir_all(&sessions).unwrap();
    mode(&sessions, 0o700);
    let record = json!({
        "id": "20260102_010203_abcdef01",
        "principalHash": "a".repeat(64),
        "source": "cli",
        "name": "milo",
        "title": "Alpha Session",
        "titleSource": "auto",
        "createdAt": "2026-01-01T00:00:00.000Z",
        "updatedAt": "2026-01-04T00:00:00.000Z",
        "memorySnapshot": {},
        "history": [],
        "events": [],
        "estimatedTokens": 1,
        "lifetimeEstimatedTokens": 1,
        "compactThresholdTokens": 700000,
        "compactionCount": 0,
        "archiveCount": 0,
    });
    write_private(
        &sessions.join("20260102_010203_abcdef01.json"),
        record.to_string().as_bytes(),
    );
    let app = router(&home);
    let (status, headers, body) = call(&app, "GET", "/.well-known/agent-card.json", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(
        headers[header::CONTENT_TYPE],
        "application/a2a+json; charset=utf-8"
    );
    assert_eq!(headers[header::CACHE_CONTROL], "no-store");
    let card: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(card["name"], "MSO Agent");
    assert_eq!(
        card["supportedInterfaces"][0]["url"],
        "http://127.0.0.1:45999/a2a/v1"
    );
    assert_eq!(
        card["securitySchemes"]["msoLocal"]["httpAuthSecurityScheme"]["bearerFormat"],
        "MSO-LOCAL-A2A"
    );

    let (status, _, body) = call(
        &app,
        "GET",
        "/.well-known/agent-card.json?session=latest",
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let card: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(card["name"], "MSO \u{00b7} Alpha Session");
    assert_eq!(
        card["supportedInterfaces"][0]["url"],
        "http://127.0.0.1:45999/a2a/v1?session=20260102_010203_abcdef01"
    );

    let (status, headers, _) = call(
        &app,
        "POST",
        "/.well-known/agent-card.json",
        &[("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(headers[header::ALLOW], "GET, HEAD");

    let (status, _, body) = call(
        &app,
        "GET",
        "/.well-known/agent-card.json?session=missing",
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body, br#"{"error":"session_not_found"}"#);

    fs::remove_file(sessions.join("20260102_010203_abcdef01.json")).unwrap();
    std::os::unix::fs::symlink(
        home.join("outside.json"),
        sessions.join("20260102_010203_abcdef01.json"),
    )
    .unwrap();
    let (status, _, body) = call(
        &app,
        "GET",
        "/.well-known/agent-card.json?session=latest",
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body, br#"{"error":"session_not_found"}"#);

    std::env::set_var("OS_A2A_INBOUND_ENABLED", "0");
    std::env::set_var("OS_A2A_ALLOW_LOOPBACK", "0");
    let (status, _, body) = call(&app, "GET", "/.well-known/agent-card.json", &[]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body, br#"{"error":"not_found"}"#);
    fs::remove_dir_all(home).unwrap();
}

#[tokio::test]
async fn agent_card_preserves_lone_surrogate_sessions_natively() {
    let _guard = env_lock().await;
    let home = scratch("agent-card-surrogate");
    fs::create_dir_all(&home).unwrap();
    materialize(&home).unwrap();
    setup_env(&home, &home.join(".mso/artcraft"));
    std::env::set_var("OS_A2A_INBOUND_ENABLED", "0");
    std::env::set_var("OS_A2A_ALLOW_LOOPBACK", "1");
    std::env::set_var("OS_A2A_LOOPBACK_ORIGIN", "http://127.0.0.1:45999");
    let sessions = home.join(".mso/agent-sessions");
    fs::create_dir_all(&sessions).unwrap();
    mode(&sessions, 0o700);
    let id = "20260102_010203_abcdef01";
    let app = router(&home);

    let surrogate = format!(
        r#"{{"id":"{id}","principalHash":"{}","source":"cli","title":"\ud83d","name":"milo","titleSource":"auto","history":[],"updatedAt":"2026-01-04T00:00:00.000Z"}}"#,
        "a".repeat(64)
    );
    write_private(&sessions.join(format!("{id}.json")), surrogate.as_bytes());
    let (status, headers, body) = call(
        &app,
        "GET",
        "/.well-known/agent-card.json?session=latest",
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["x-mso-native-handler"], "agent_card");
    let text = String::from_utf8_lossy(&body);
    assert!(text.contains(r#""name":"MSO · \ud83d""#), "{text}");
    assert!(text.contains(r#""name":"\ud83d""#), "{text}");

    let mut astral = "x".repeat(119);
    astral.push('\u{1f600}');
    let record = json!({
        "id": id,
        "principalHash": "a".repeat(64),
        "source": "cli",
        "name": "milo",
        "title": astral,
        "titleSource": "auto",
        "history": [],
        "updatedAt": "2026-01-04T00:00:00.000Z",
    });
    write_private(
        &sessions.join(format!("{id}.json")),
        record.to_string().as_bytes(),
    );
    let (status, headers, body) = call(
        &app,
        "GET",
        "/.well-known/agent-card.json?session=latest",
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(headers["x-mso-native-handler"], "agent_card");
    let text = String::from_utf8_lossy(&body);
    assert!(
        text.contains(&format!(r#""name":"{}\ud83d""#, "x".repeat(119))),
        "{text}"
    );

    let bad_events = json!({
        "id": id,
        "principalHash": "a".repeat(64),
        "source": "cli",
        "name": "milo",
        "title": "Bad Events",
        "titleSource": "auto",
        "history": [],
        "events": [null],
        "updatedAt": "2026-01-04T00:00:00.000Z",
    });
    write_private(
        &sessions.join(format!("{id}.json")),
        bad_events.to_string().as_bytes(),
    );
    let (status, _, body) = call(
        &app,
        "GET",
        "/.well-known/agent-card.json?session=latest",
        &[],
    )
    .await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(body, br#"{"error":"session_not_found"}"#);
    fs::remove_dir_all(home).unwrap();
}
