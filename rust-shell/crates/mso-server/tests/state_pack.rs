//! Route-level tests for the standalone owner state reads. Each test uses a
//! disposable fixture home and synthetic tokens only.

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use http_body_util::BodyExt;
use mso_server::config::RuntimeInfo;
use mso_session::SessionSource;
use mso_shell_core::ownership::{method_owner, Owner};
use ring::hmac;
use std::{
    fs,
    os::unix::fs::{symlink, PermissionsExt},
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tower::ServiceExt;

const SECRET: &str = "fixture-session-secret-for-the-shadow-comparison";
const CHANNELS: &str = "/api/v1/channels";
const COMPOSIO: &str = "/api/v1/integrations/composio/session";
static ENV: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static NEXT: std::sync::Mutex<u64> = std::sync::Mutex::new(0);

struct Fixture {
    home: PathBuf,
    app: axum::Router,
}

impl Fixture {
    fn new() -> Self {
        let mut counter = NEXT.lock().unwrap();
        *counter += 1;
        let home = std::env::temp_dir().join(format!(
            "mso-state-pack-{}-{}",
            std::process::id(),
            *counter
        ));
        let _ = fs::remove_dir_all(&home);
        fs::create_dir_all(&home).unwrap();
        mso_server::fixture::materialize(&home).unwrap();
        std::env::set_var("HOME", &home);
        std::env::set_var("OS_PUBLIC_ORIGIN", "https://mso.example.com");
        std::env::set_var("OS_SESSION_SECRET", SECRET);
        for key in [
            "MSO_HOME",
            "OS_DEVICE_STORE",
            "OS_INFRA_STORE",
            "OS_CHANNEL_STORE",
            "NEXT_PUBLIC_OS_DEMO",
            "MSO_SURFACE_APPS_JSON",
            "MSO_SURFACE_APPS_FILE",
            "NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE",
            "N8N_PUBLIC_URL",
            "OS_MCP_UI_ORIGIN",
        ] {
            std::env::remove_var(key);
        }
        let sessions =
            SessionSource::new(&home.join(".mso"), None, |name| std::env::var(name).ok());
        let runtime = Arc::new(RuntimeInfo::from_lookup(|_| None));
        let app = mso_server::app(runtime, None, Arc::new(sessions));
        Self { home, app }
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.home);
    }
}

fn device_id(n: u8) -> String {
    format!("f1c70000-0000-4000-8000-00000000000{n}")
}

fn cookie(n: u8) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let payload = serde_json::json!({
        "issued_at": now - 1000,
        "expires_at": now + 3_600_000,
        "device_id": device_id(n),
        "cookie_scope": "host",
        "cookie_epoch": "fixture-epoch-0000"
    });
    let encoded = URL_SAFE_NO_PAD.encode(payload.to_string());
    let key = hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("__Host-session={encoded}.{signature}")
}

fn write(path: &Path, bytes: &[u8], mode: u32) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
        fs::set_permissions(parent, fs::Permissions::from_mode(0o700)).unwrap();
    }
    let _ = fs::remove_file(path);
    let _ = fs::remove_dir_all(path);
    fs::write(path, bytes).unwrap();
    fs::set_permissions(path, fs::Permissions::from_mode(mode)).unwrap();
}

fn infra_value() -> serde_json::Value {
    serde_json::json!({
        "version": 2,
        "instanceId": "00000000-0000-4000-8000-000000000000",
        "defaultUser": "fixture",
        "users": {
            "fixture": {
                "id": "fixture", "uid": "fixture-uid", "label": "Synthetic fixture owner",
                "defaults": { "composio": "project", "telegram": "tg" },
                "connections": {
                    "composio": {
                        "project": { "id": "project", "uid": "conn-project", "label": "Project", "provider": "composio", "source": "direct", "authMethod": "project", "scope": "project", "revision": 1, "values": { "apiKey": "ak_project_synthetic" }, "createdAt": 0, "updatedAt": 0 },
                        "connect": { "id": "connect", "uid": "conn-connect", "label": "Connect", "provider": "composio", "source": "direct", "authMethod": "project", "scope": "project", "revision": 1, "values": { "apiKey": "ck_consumer_synthetic" }, "createdAt": 0, "updatedAt": 0 },
                        "alias": { "id": "alias", "uid": "legacy:conn-alias", "label": "Alias", "provider": "composio", "source": "direct", "authMethod": "project", "scope": "project", "revision": 1, "values": {}, "sharedFrom": { "user": "fixture", "connection": "project", "provider": "composio" }, "createdAt": 0, "updatedAt": 0 }
                    },
                    "telegram": {
                        "tg": { "id": "tg", "uid": "conn-tg", "label": "Telegram", "provider": "telegram", "source": "direct", "authMethod": "direct", "scope": "account", "revision": 2, "values": { "botToken": "123456789:ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefgh", "webhookSecret": "WebhookSecret_fixture_1" }, "createdAt": 0, "updatedAt": 0, "verifiedAt": 5, "lastCheck": { "revision": 2, "checkedAt": 9, "result": "verified" } }
                    }
                }
            }
        },
        "bindings": []
    })
}

fn channels_value() -> serde_json::Value {
    serde_json::json!({
        "version": 1, "revision": 4,
        "channels": [{
            "id": "11111111-1111-4111-8111-111111111111", "name": "Ops",
            "provider": "telegram",
            "credential": { "user": "fixture", "connection": "tg" },
            "enabled": true, "defaultTarget": "-123456789",
            "createdAt": "2027-01-02T00:00:00.000Z", "updatedAt": "2027-01-02T00:00:01.000Z",
            "lastCheck": { "at": "2027-01-02T00:00:02.000Z", "ok": true, "detail": "synthetic" }
        }, {
            "id": "22222222-2222-4222-8222-222222222222", "name": "Missing",
            "provider": "telegram",
            "credential": { "user": "fixture", "connection": "absent" },
            "enabled": false,
            "createdAt": "2027-01-02T00:00:00.000Z", "updatedAt": "2027-01-02T00:00:01.000Z"
        }]
    })
}

fn write_stores(fixture: &Fixture) {
    write(
        &fixture.home.join(".mso/private/infra-providers.json"),
        serde_json::to_string_pretty(&infra_value())
            .unwrap()
            .as_bytes(),
        0o600,
    );
    write(
        &fixture.home.join(".mso/private/channels.json"),
        serde_json::to_string_pretty(&channels_value())
            .unwrap()
            .as_bytes(),
        0o600,
    );
}

struct Reply {
    status: StatusCode,
    headers: axum::http::HeaderMap,
    body: Vec<u8>,
}

async fn call(
    fixture: &Fixture,
    method: &str,
    target: &str,
    cookie: Option<&str>,
    extra: &[(&str, &str)],
) -> Reply {
    let mut builder = Request::builder()
        .method(method)
        .uri(target)
        .header(header::HOST, "mso.example.com");
    if let Some(cookie) = cookie {
        builder = builder.header(header::COOKIE, cookie);
    }
    for (name, value) in extra {
        builder = builder.header(*name, *value);
    }
    let response = fixture
        .app
        .clone()
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let body = response
        .into_body()
        .collect()
        .await
        .unwrap()
        .to_bytes()
        .to_vec();
    Reply {
        status,
        headers,
        body,
    }
}

fn text(reply: &Reply) -> String {
    String::from_utf8_lossy(&reply.body).into_owned()
}

#[tokio::test]
async fn channels_requires_owner_and_never_returns_channel_or_integration_secrets() {
    let _guard = ENV.lock().await;
    let fixture = Fixture::new();
    write_stores(&fixture);
    let owner = cookie(1);
    let owner_reply = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(owner_reply.status, StatusCode::OK);
    assert_eq!(
        owner_reply.headers.get("x-mso-native-handler").unwrap(),
        "channels"
    );
    assert_eq!(
        owner_reply.headers.get("cache-control").unwrap(),
        "no-store, private"
    );
    assert_eq!(
        owner_reply.headers.get("referrer-policy").unwrap(),
        "no-referrer"
    );
    assert_eq!(
        owner_reply.headers.get("x-content-type-options").unwrap(),
        "nosniff"
    );
    let body = text(&owner_reply);
    assert!(body.starts_with(r#"{"version":1,"revision":4,"channels":["#));
    assert!(body.contains(r#""stored":true"#));
    assert!(body.contains(r#""state":"verified""#));
    assert!(body.contains(r#""error":"connection_not_found""#));
    assert!(!body.contains("123456789:"));
    assert!(!body.contains("WebhookSecret_fixture_1"));
    assert!(!body.contains("ak_project_synthetic"));
    assert!(!body.contains("ck_consumer_synthetic"));

    for (n, status) in [
        (2, StatusCode::FORBIDDEN),
        (3, StatusCode::FORBIDDEN),
        (4, StatusCode::FORBIDDEN),
    ] {
        let reply = call(&fixture, "GET", CHANNELS, Some(&cookie(n)), &[]).await;
        assert_eq!(reply.status, status);
        assert_eq!(text(&reply), r#"{"error":"owner_required"}"#);
        assert_eq!(
            reply.headers.get("x-mso-native-handler").unwrap(),
            "channels"
        );
    }
    let anonymous = call(&fixture, "GET", CHANNELS, None, &[]).await;
    assert_eq!(anonymous.status, StatusCode::FORBIDDEN);
    assert_eq!(text(&anonymous), r#"{"error":"owner_required"}"#);
    let forged = call(
        &fixture,
        "GET",
        CHANNELS,
        Some(&cookie(3)),
        &[("X-MSO-Native-Authorized", CHANNELS)],
    )
    .await;
    assert_eq!(forged.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn composio_session_reports_only_key_kinds_and_handles_invalid_params() {
    let _guard = ENV.lock().await;
    let fixture = Fixture::new();
    write_stores(&fixture);
    let owner = cookie(1);
    for (connection, kind) in [
        ("project", r#""project""#),
        ("connect", r#""connect""#),
        ("alias", r#""project""#),
    ] {
        let target = format!("{COMPOSIO}?user=fixture&connection={connection}");
        let reply = call(&fixture, "GET", &target, Some(&owner), &[]).await;
        assert_eq!(reply.status, StatusCode::OK, "{connection}");
        assert_eq!(text(&reply), format!(r#"{{"keyKind":{kind}}}"#));
        assert_eq!(
            reply.headers.get("x-mso-native-handler").unwrap(),
            "composio_session"
        );
        assert!(!text(&reply).contains("synthetic"));
    }
    for (target, status, error) in [
        (COMPOSIO.to_owned(), StatusCode::BAD_REQUEST, "invalid_user"),
        (
            format!("{COMPOSIO}?user=fixture"),
            StatusCode::BAD_REQUEST,
            "invalid_connection",
        ),
        (
            format!("{COMPOSIO}?connection=project"),
            StatusCode::BAD_REQUEST,
            "invalid_user",
        ),
        (
            format!("{COMPOSIO}?user=__proto__&connection=project"),
            StatusCode::BAD_REQUEST,
            "invalid_user",
        ),
        (
            format!("{COMPOSIO}?user=fixture&connection=a%2Fb"),
            StatusCode::BAD_REQUEST,
            "invalid_connection",
        ),
        (
            format!("{COMPOSIO}?user=missing&connection=project"),
            StatusCode::NOT_FOUND,
            "user_not_found",
        ),
        (
            format!("{COMPOSIO}?user=fixture&connection=missing"),
            StatusCode::NOT_FOUND,
            "connection_not_found",
        ),
    ] {
        let reply = call(&fixture, "GET", &target, Some(&owner), &[]).await;
        assert_eq!(reply.status, status, "{target}");
        assert_eq!(
            text(&reply),
            format!(r#"{{"error":"{error}"}}"#),
            "{target}"
        );
    }
    let viewer = call(
        &fixture,
        "GET",
        &format!("{COMPOSIO}?user=fixture&connection=project"),
        Some(&cookie(3)),
        &[],
    )
    .await;
    assert_eq!(viewer.status, StatusCode::FORBIDDEN);
    assert_eq!(text(&viewer), r#"{"error":"owner_required"}"#);
    let anonymous = call(
        &fixture,
        "GET",
        &format!("{COMPOSIO}?user=fixture&connection=project"),
        None,
        &[],
    )
    .await;
    assert_eq!(anonymous.status, StatusCode::FORBIDDEN);
}

#[tokio::test]
async fn non_get_rejections_keep_csrf_and_allow_post_with_bun() {
    let _guard = ENV.lock().await;
    let fixture = Fixture::new();
    write_stores(&fixture);
    let owner = cookie(1);
    for (path, marker) in [(CHANNELS, "channels"), (COMPOSIO, "composio_session")] {
        let put = call(&fixture, "PUT", path, Some(&owner), &[]).await;
        assert_eq!(put.status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(put.headers.get(header::ALLOW).unwrap(), "GET, HEAD, POST");
        assert_eq!(text(&put), r#"{"error":"Method Not Allowed"}"#);
        assert_eq!(put.headers.get("x-mso-native-handler").unwrap(), marker);
        let cross = call(
            &fixture,
            "POST",
            path,
            None,
            &[("Sec-Fetch-Site", "cross-site")],
        )
        .await;
        assert_eq!(cross.status, StatusCode::FORBIDDEN);
        assert_eq!(text(&cross), r#"{"error":"cross_origin_blocked"}"#);
        for headers in [vec![("Sec-Fetch-Site", "same-origin")], vec![]] {
            let post = call(&fixture, "POST", path, Some(&owner), &headers).await;
            assert_eq!(post.status, StatusCode::NOT_FOUND);
            assert_eq!(
                serde_json::from_slice::<serde_json::Value>(&post.body).unwrap(),
                serde_json::json!({"error":"not_ported","path":path,"owner":"bun"})
            );
            assert!(post.headers.get("x-mso-native-handler").is_none());
        }
        let session_cookie = owner.replacen("__Host-session=", "session=", 1);
        let post_session = call(&fixture, "POST", path, Some(&session_cookie), &[]).await;
        assert_eq!(post_session.status, StatusCode::NOT_FOUND);
        assert!(post_session.headers.get("x-mso-native-handler").is_none());
        let oversized = call(
            &fixture,
            "POST",
            path,
            Some(&owner),
            &[("content-length", "1048577")],
        )
        .await;
        assert_eq!(oversized.status, StatusCode::PAYLOAD_TOO_LARGE);
        assert_eq!(oversized.headers.get("cache-control").unwrap(), "no-store");
        assert_eq!(
            oversized.headers.get("x-mso-native-handler").unwrap(),
            marker
        );
        assert!(oversized.body.is_empty());
        let absolute = format!("http://mso.example.com{path}");
        let post_absolute = call(&fixture, "POST", &absolute, Some(&owner), &[]).await;
        assert_eq!(post_absolute.status, StatusCode::BAD_REQUEST);
        assert_eq!(
            post_absolute.headers.get("x-mso-native-handler").unwrap(),
            marker
        );
        assert!(post_absolute.body.is_empty());
        let trace = call(&fixture, "TRACE", path, Some(&owner), &[]).await;
        assert_eq!(trace.status, StatusCode::METHOD_NOT_ALLOWED);
        assert!(trace.body.is_empty());
    }
    // The held JEV control plane is still owned by Bun.
    let jev = call(&fixture, "GET", "/api/v1/jev", Some(&owner), &[]).await;
    assert_eq!(jev.status, StatusCode::NOT_FOUND);
    assert_eq!(
        serde_json::from_slice::<serde_json::Value>(&jev.body).unwrap()["error"],
        "not_ported"
    );
    assert!(jev.headers.get("x-mso-native-handler").is_none());
    assert_eq!(method_owner("GET", CHANNELS), Owner::Rust);
    assert_eq!(method_owner("GET", COMPOSIO), Owner::Rust);
    assert_eq!(method_owner("POST", CHANNELS), Owner::Bun);
    assert_eq!(method_owner("POST", COMPOSIO), Owner::Bun);
    assert_eq!(method_owner("GET", "/api/v1/jev"), Owner::Bun);
}

#[tokio::test]
async fn store_links_directories_modes_and_validation_fail_closed() {
    let _guard = ENV.lock().await;
    let fixture = Fixture::new();
    write_stores(&fixture);
    let owner = cookie(1);
    let channels_file = fixture.home.join(".mso/private/channels.json");
    let infra_file = fixture.home.join(".mso/private/infra-providers.json");

    // Symlinked channel store is refused as a generic read failure.
    let valid_channels = fs::read(&channels_file).unwrap();
    write(
        &fixture.home.join(".mso/private/channels-target.json"),
        &valid_channels,
        0o600,
    );
    fs::remove_file(&channels_file).unwrap();
    symlink(
        fixture.home.join(".mso/private/channels-target.json"),
        &channels_file,
    )
    .unwrap();
    let linked = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(linked.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&linked), r#"{"error":"channel_operation_failed"}"#);

    // Broad permissions and an oversized store are unsafe.
    write(&channels_file, &valid_channels, 0o644);
    let mode = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(mode.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&mode), r#"{"error":"unsafe_channel_store"}"#);
    write(&channels_file, &vec![b' '; 1024 * 1024 + 1], 0o600);
    let oversized = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(oversized.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&oversized), r#"{"error":"unsafe_channel_store"}"#);

    // A directory is never a valid store.
    fs::remove_file(&channels_file).unwrap();
    fs::create_dir(&channels_file).unwrap();
    let directory = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(directory.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&directory), r#"{"error":"unsafe_channel_store"}"#);

    // Invalid channel JSON uses the generic failure code.
    write(&channels_file, b"{", 0o600);
    let corrupt = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(corrupt.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&corrupt), r#"{"error":"channel_operation_failed"}"#);
    // A secret-shaped key is refused by the schema.
    let secret = serde_json::json!({"version":1,"revision":0,"channels":[{
        "id":"11111111-1111-4111-8111-111111111111","name":"x","provider":"telegram",
        "credential":{"user":"fixture","connection":"tg"},"token":"x",
        "createdAt":"2027-01-02T00:00:00.000Z","updatedAt":"2027-01-02T00:00:01.000Z"
    }]});
    write(&channels_file, secret.to_string().as_bytes(), 0o600);
    let forbidden = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(forbidden.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&forbidden), r#"{"error":"secret_input_forbidden"}"#);

    // Symlinked and broad integration stores fail validation before selection.
    fs::remove_file(&channels_file).unwrap();
    write(&channels_file, &valid_channels, 0o600);
    let valid_infra = fs::read(&infra_file).unwrap();
    write(
        &fixture.home.join(".mso/private/infra-target.json"),
        &valid_infra,
        0o600,
    );
    fs::remove_file(&infra_file).unwrap();
    symlink(
        fixture.home.join(".mso/private/infra-target.json"),
        &infra_file,
    )
    .unwrap();
    let target = format!("{COMPOSIO}?user=fixture&connection=project");
    let linked = call(&fixture, "GET", &target, Some(&owner), &[]).await;
    assert_eq!(linked.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        text(&linked),
        r#"{"error":"invalid_or_unsafe_integration_store"}"#
    );
    let channels_linked = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(channels_linked.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        text(&channels_linked),
        r#"{"error":"channel_operation_failed"}"#
    );
    write(&infra_file, &valid_infra, 0o644);
    let mode = call(&fixture, "GET", &target, Some(&owner), &[]).await;
    assert_eq!(mode.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        text(&mode),
        r#"{"error":"invalid_or_unsafe_integration_store"}"#
    );
    write(&infra_file, &valid_infra, 0o600);

    // Invalid variables and runtime fields are rejected with the Bun codes.
    let mut invalid = infra_value();
    invalid["variables"] = serde_json::json!({
        "bad": {"provider":"composio","user":"fixture","connection":"project"}
    });
    write(&infra_file, invalid.to_string().as_bytes(), 0o600);
    let variables = call(&fixture, "GET", &target, Some(&owner), &[]).await;
    assert_eq!(variables.status, StatusCode::BAD_REQUEST);
    assert_eq!(text(&variables), r#"{"error":"invalid_variable_key"}"#);
    let mut runtime = infra_value();
    runtime["users"]["fixture"]["connections"]["github"] = serde_json::json!({
        "work": { "id":"work","uid":"gh-1","label":"GH","provider":"github","source":"direct","authMethod":"direct","scope":"account","revision":1,"values":{},"createdAt":0,"updatedAt":0,"googleOAuth":{"redirectUri":"https://mso.example.com/cb"} }
    });
    write(&infra_file, runtime.to_string().as_bytes(), 0o600);
    let runtime = call(&fixture, "GET", &target, Some(&owner), &[]).await;
    assert_eq!(runtime.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        text(&runtime),
        r#"{"error":"invalid_google_runtime_store"}"#
    );

    // A symlinked device store is ambiguous authority, not an anonymous grant.
    write_stores(&fixture);
    let devices = fixture.home.join(".mso/auth-devices.json");
    fs::remove_file(&devices).unwrap();
    symlink(fixture.home.join(".mso/auth-devices.saved"), &devices).unwrap();
    let ambiguous = call(&fixture, "GET", CHANNELS, Some(&owner), &[]).await;
    assert_eq!(ambiguous.status, StatusCode::BAD_GATEWAY);
    assert!(ambiguous.body.is_empty());
    assert!(ambiguous.headers.get("x-mso-native-handler").is_none());
}
