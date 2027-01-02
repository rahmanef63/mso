//! `GET /api/v1/camoufox/session` over the real router: role checks, viewer
//! origin and ticket claims, password projection, held methods and neighbours.

use std::{
    ffi::OsString,
    fs,
    io::Write,
    os::unix::fs::PermissionsExt,
    path::{Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    body::Body,
    http::{header, HeaderMap, Method, Request, StatusCode},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use http_body_util::BodyExt;
use mso_server::{app, config::RuntimeInfo, fixture::materialize, sys::BunOrigin};
use mso_session::SessionSource;
use mso_shell_core::ownership::{method_owner, owner_of, Owner, CAMOUFOX_SESSION};
use ring::hmac;
use serde_json::{json, Value};
use tower::ServiceExt;

const SECRET: &str = "fixture-session-secret-for-camoufox-session";
const OWNER: &str = "f1c70000-0000-4000-8000-000000000001";
const OPERATOR: &str = "f1c70000-0000-4000-8000-000000000002";
const VIEWER: &str = "f1c70000-0000-4000-8000-000000000003";
const REVOKED: &str = "f1c70000-0000-4000-8000-000000000004";
const PATH: &str = "/api/v1/camoufox/session";
const HANDLER_JSON: &str = "application/json;charset=utf-8";
const ROUTER_JSON: &str = "application/json";

struct Env {
    saved: Vec<(&'static str, Option<OsString>)>,
}

impl Env {
    fn new(keys: &[&'static str]) -> Self {
        Self {
            saved: keys
                .iter()
                .map(|key| (*key, std::env::var_os(key)))
                .collect(),
        }
    }

    fn set(&self, key: &str, value: Option<&str>) {
        match value {
            Some(value) => std::env::set_var(key, value),
            None => std::env::remove_var(key),
        }
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        for (key, value) in &self.saved {
            match value {
                Some(value) => std::env::set_var(key, value),
                None => std::env::remove_var(key),
            }
        }
    }
}

struct Reply {
    status: StatusCode,
    headers: HeaderMap,
    body: String,
}

fn sign_payload(payload: &str, secret: &str) -> String {
    let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("{encoded}.{signature}")
}

fn token_with(device: &str, extra: &str, secret: &str) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let payload = format!(
        r#"{{"issued_at":{},"expires_at":{},"device_id":"{}","cookie_scope":"host","cookie_epoch":"fixture-epoch-0000"{}}}"#,
        now.saturating_sub(1000),
        now + 3_600_000,
        device,
        extra
    );
    sign_payload(&payload, secret)
}

fn token(device: &str, extra: &str) -> String {
    token_with(device, extra, SECRET)
}

fn cookie(device: &str) -> String {
    format!("__Host-session={}", token(device, ""))
}

fn temp_home() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let home = std::env::temp_dir().join(format!(
        "mso-camoufox-session-{}-{nanos}",
        std::process::id()
    ));
    materialize(&home).unwrap();
    fs::set_permissions(&home, fs::Permissions::from_mode(0o700)).unwrap();
    fs::set_permissions(home.join(".mso"), fs::Permissions::from_mode(0o700)).unwrap();
    home
}

fn password_file(home: &Path, bytes: &[u8]) {
    let dir = home.join(".vnc");
    let _ = fs::create_dir_all(&dir);
    let file = dir.join("passwd.txt");
    let _ = fs::remove_dir_all(&file);
    let _ = fs::remove_file(&file);
    let mut handle = fs::File::create(&file).unwrap();
    handle.write_all(bytes).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
}

fn reset_password_file(home: &Path) {
    let path = home.join(".vnc/passwd.txt");
    let _ = fs::remove_file(&path);
    let _ = fs::remove_dir_all(&path);
    let target = home.join(".vnc/custom.txt");
    let _ = fs::remove_file(&target);
}

async fn call(
    bun: BunOrigin,
    method: Method,
    target: &str,
    host: &str,
    extra: &[(&str, &str)],
) -> Reply {
    let home = std::env::var("HOME").unwrap();
    let state = Path::new(&home).join(".mso");
    let sessions = SessionSource::new(&state, None, |name| std::env::var(name).ok());
    let mut builder = Request::builder()
        .method(method)
        .uri(target)
        .header(header::HOST, host);
    for (name, value) in extra {
        builder = builder.header(*name, *value);
    }
    let runtime = Arc::new(RuntimeInfo::from_lookup(|_| None));
    let response = app(runtime, bun, Arc::new(sessions))
        .oneshot(builder.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let headers = response.headers().clone();
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    Reply {
        status,
        headers,
        body: String::from_utf8(bytes.to_vec()).unwrap(),
    }
}

fn assert_baseline(reply: &Reply, content_type: &str) {
    assert_eq!(reply.headers["content-type"], content_type);
    assert_eq!(reply.headers["x-content-type-options"], "nosniff");
    assert_eq!(
        reply.headers["strict-transport-security"],
        "max-age=31536000"
    );
    assert_eq!(
        reply.headers["permissions-policy"],
        "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)"
    );
    assert_eq!(
        reply.headers["x-robots-tag"],
        "noindex, nofollow, noarchive"
    );
    assert!(!reply.headers.contains_key("set-cookie"));
}

fn assert_marker(reply: &Reply) {
    assert_eq!(reply.headers["x-mso-native-handler"], "camoufox_session");
}

fn assert_error(reply: &Reply, status: StatusCode, code: &str, content_type: &str) {
    assert_eq!(reply.status, status, "{}", reply.body);
    assert_baseline(reply, content_type);
    assert_marker(reply);
    assert!(!reply.headers.contains_key("cache-control"));
    assert_eq!(reply.body, format!("{{\"error\":\"{code}\"}}"));
}

fn ticket_claims(body: &str, before: u128, after: u128, device: &str, secret: &str) -> Value {
    let value: Value = serde_json::from_str(body).unwrap();
    let ticket = value["viewerTicket"].as_str().unwrap();
    let (encoded, signature) = ticket.split_once('.').unwrap();
    assert_eq!(signature.len(), 43);
    let key = hmac::Key::new(
        hmac::HMAC_SHA256,
        format!("camoufox-viewer-ticket:{secret}").as_bytes(),
    );
    assert_eq!(
        URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes())),
        signature
    );
    let raw = String::from_utf8(URL_SAFE_NO_PAD.decode(encoded).unwrap()).unwrap();
    let claims: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(claims.as_object().unwrap().len(), 6);
    assert_eq!(claims["device_id"], device);
    assert_eq!(claims["cookie_scope"], "camoufox-viewer");
    assert_eq!(claims["cookie_epoch"], "camoufox-viewer-v1");
    let expires = claims["expires_at"].as_u64().unwrap() as u128;
    let parent = claims["parent_expires_at"].as_u64().unwrap() as u128;
    assert!(expires <= parent);
    assert!(expires <= after + 60_000 && expires >= before.saturating_add(55_000));
    assert_eq!(
        raw,
        format!(
            r#"{{"issued_at":{},"expires_at":{},"parent_expires_at":{},"device_id":"{device}","cookie_scope":"camoufox-viewer","cookie_epoch":"camoufox-viewer-v1"}}"#,
            claims["issued_at"], claims["expires_at"], claims["parent_expires_at"]
        )
    );
    claims
}

#[test]
fn ownership_is_get_only_for_the_session_route() {
    assert_eq!(method_owner("GET", CAMOUFOX_SESSION), Owner::Rust);
    assert_eq!(owner_of(CAMOUFOX_SESSION), Owner::Rust);
    for method in ["HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"] {
        assert_eq!(
            method_owner(method, CAMOUFOX_SESSION),
            Owner::Bun,
            "{method}"
        );
    }
    for path in [
        "/api/v1/camoufox/service",
        "/api/v1/camoufox/session/extra",
        "/api/v1/camoufox/session//",
        "/api/v1/camoufox",
    ] {
        assert_eq!(method_owner("GET", path), Owner::Bun, "{path}");
    }
}

#[tokio::test]
async fn camoufox_session_contract() {
    let env = Env::new(&[
        "HOME",
        "MSO_HOME",
        "OS_DEVICE_STORE",
        "OS_PUBLIC_ORIGIN",
        "OS_SESSION_SECRET",
        "NEXT_PUBLIC_OS_DEMO",
        "NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE",
        "CAMOUFOX_VIEWER_ORIGIN",
        "CAMOUFOX_VNC_PASSWD_TEXT",
    ]);
    let home = temp_home();
    env.set("HOME", Some(home.to_str().unwrap()));
    env.set("MSO_HOME", None);
    env.set("OS_DEVICE_STORE", None);
    env.set("OS_PUBLIC_ORIGIN", Some("https://mso.example.com"));
    env.set("OS_SESSION_SECRET", Some(SECRET));
    env.set("NEXT_PUBLIC_OS_DEMO", None);
    env.set("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE", None);
    env.set("CAMOUFOX_VIEWER_ORIGIN", None);
    env.set("CAMOUFOX_VNC_PASSWD_TEXT", None);
    let _ = fs::remove_dir_all(home.join(".vnc"));
    password_file(&home, b"vncpassword\n");

    let owner = cookie(OWNER);
    let operator = cookie(OPERATOR);
    let viewer = cookie(VIEWER);

    // Operator and owner read the password and get a signed one-minute ticket.
    for (name, session) in [("owner", &owner), ("operator", &operator)] {
        let before = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let reply = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", session)],
        )
        .await;
        let after = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis();
        assert_eq!(reply.status, StatusCode::OK, "{name}: {}", reply.body);
        assert_baseline(&reply, "application/json;charset=utf-8");
        assert_marker(&reply);
        assert_eq!(reply.headers["cache-control"], "no-store");
        let value: Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 4);
        assert_eq!(value["password"], "vncpassword");
        assert_eq!(value["viewerOrigin"], "https://camoufox.example.com");
        assert_eq!(value["viewerPathPrefix"], "/_mso-camoufox");
        assert!(reply.body.starts_with(
            r#"{"password":"vncpassword","viewerOrigin":"https://camoufox.example.com","viewerTicket":""#
        ));
        assert!(reply
            .body
            .ends_with(r#"","viewerPathPrefix":"/_mso-camoufox"}"#));
        let claims = ticket_claims(
            &reply.body,
            before,
            after,
            if name == "owner" { OWNER } else { OPERATOR },
            SECRET,
        );
        assert!(claims["issued_at"].as_u64().unwrap() >= 1000);
    }

    // Trailing slash, query and HEAD.
    for target in [
        format!("{PATH}/"),
        format!("{PATH}?x=1"),
        format!("{PATH}/?x=1"),
    ] {
        let reply = call(
            None,
            Method::GET,
            &target,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK, "{target}");
        assert_marker(&reply);
        assert_eq!(reply.headers["cache-control"], "no-store");
    }
    let head = call(
        None,
        Method::HEAD,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(head.status, StatusCode::OK);
    assert_eq!(head.body, "");
    assert_baseline(&head, "application/json;charset=utf-8");
    assert_marker(&head);
    assert_eq!(head.headers["cache-control"], "no-store");

    // Viewer mode never exposes the raw password and decodes the query.
    for target in [
        format!("{PATH}?mode=viewer"),
        format!("{PATH}?x=1&mode=view%65r"),
    ] {
        let reply = call(
            None,
            Method::GET,
            &target,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(reply.status, StatusCode::OK);
        let value: Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(value.as_object().unwrap().len(), 4);
        assert_eq!(value["hasPassword"], true);
        assert!(value.get("password").is_none());
        assert!(reply.body.starts_with(
            r#"{"hasPassword":true,"viewerOrigin":"https://camoufox.example.com","viewerTicket":""#
        ));
        assert!(reply
            .body
            .ends_with(r#"","viewerPathPrefix":"/_mso-camoufox"}"#));
    }

    // Missing, directory, invalid UTF-8 and env-overridden password files.
    reset_password_file(&home);
    let missing = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(missing.status, StatusCode::OK);
    let value: Value = serde_json::from_str(&missing.body).unwrap();
    assert_eq!(value.as_object().unwrap().len(), 5);
    assert_eq!(value["password"], Value::Null);
    assert_eq!(value["viewerOrigin"], "https://camoufox.example.com");
    assert_eq!(value["viewerPathPrefix"], "/_mso-camoufox");
    assert_eq!(value["reason"], "no_password_file");
    assert!(missing.body.starts_with(
        r#"{"password":null,"viewerOrigin":"https://camoufox.example.com","viewerTicket":""#
    ));
    assert!(missing
        .body
        .ends_with(r#"","viewerPathPrefix":"/_mso-camoufox","reason":"no_password_file"}"#));
    let viewer_missing = call(
        None,
        Method::GET,
        &format!("{PATH}?mode=viewer"),
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(viewer_missing.status, StatusCode::OK);
    let value: Value = serde_json::from_str(&viewer_missing.body).unwrap();
    assert_eq!(value["hasPassword"], false);
    assert!(value.get("password").is_none());
    let upper_mode = call(
        None,
        Method::GET,
        &format!("{PATH}?mode=VIEWER"),
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&upper_mode.body).unwrap();
    assert_eq!(value["password"], Value::Null);

    let custom = home.join(".vnc/custom.txt");
    fs::write(&custom, " custom\u{85}\n".as_bytes()).unwrap();
    env.set("CAMOUFOX_VNC_PASSWD_TEXT", Some(custom.to_str().unwrap()));
    let overridden = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&overridden.body).unwrap();
    assert_eq!(value["password"], "custom\u{85}");
    password_file(&home, b"homesecret\n");
    env.set("CAMOUFOX_VNC_PASSWD_TEXT", Some(""));
    let empty_override = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&empty_override.body).unwrap();
    assert_eq!(value["password"], Value::Null);
    assert_eq!(value["reason"], "no_password_file");
    env.set("CAMOUFOX_VNC_PASSWD_TEXT", None);

    password_file(&home, &[b'a', 0xff, b'b', b'\n']);
    let invalid_utf8 = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&invalid_utf8.body).unwrap();
    assert_eq!(value["password"], "a\u{fffd}b");

    reset_password_file(&home);
    fs::create_dir_all(home.join(".vnc/passwd.txt")).unwrap();
    let directory = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&directory.body).unwrap();
    assert_eq!(value["password"], Value::Null);
    assert_eq!(value["reason"], "no_password_file");
    password_file(&home, b"vncpassword\n");

    // Authentication refusals and allowed legacy sessions.
    let anonymous = call(None, Method::GET, PATH, "mso.example.com", &[]).await;
    assert_error(
        &anonymous,
        StatusCode::UNAUTHORIZED,
        "Unauthorized",
        HANDLER_JSON,
    );
    let expired_payload = format!(
        r#"{{"issued_at":{},"expires_at":1,"device_id":"{OWNER}","cookie_scope":"host","cookie_epoch":"fixture-epoch-0000"}}"#,
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis()
            .saturating_sub(1000)
    );
    let expired = format!("__Host-session={}", sign_payload(&expired_payload, SECRET));
    let unknown = cookie("f1c70000-0000-4000-8000-000000000009");
    let revoked = format!("__Host-session={}", token(REVOKED, ""));
    let old_epoch = format!(
        "__Host-session={}",
        token(OWNER, r#","cookie_epoch":"old-epoch-00000000""#)
    );
    let wrong_scope = format!(
        "__Host-session={}",
        token(OWNER, r#","cookie_scope":"domain:example.com""#)
    );
    let before_approval = format!("__Host-session={}", token(OWNER, r#","issued_at":999"#));
    for value in [
        viewer.clone(),
        expired,
        unknown,
        revoked,
        old_epoch,
        wrong_scope,
        before_approval,
    ] {
        let reply = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", &value)],
        )
        .await;
        assert_error(
            &reply,
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
            HANDLER_JSON,
        );
    }
    let legacy = format!("session={}", token(OWNER, ""));
    let legacy_reply = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &legacy)],
    )
    .await;
    assert_eq!(legacy_reply.status, StatusCode::OK);
    let forged_header = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("x-mso-native-authorized", PATH)],
    )
    .await;
    assert_error(
        &forged_header,
        StatusCode::UNAUTHORIZED,
        "Unauthorized",
        HANDLER_JSON,
    );
    let bearer = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("authorization", &format!("Bearer {}", token(OWNER, "")))],
    )
    .await;
    assert_error(
        &bearer,
        StatusCode::UNAUTHORIZED,
        "Unauthorized",
        HANDLER_JSON,
    );

    // Uncertain cookies, signatures and hosts fall back; with Bun absent, 502.
    let forged = format!(
        "__Host-session={}",
        token_with(OWNER, "", &format!("{SECRET}-other"))
    );
    let invalid_then_owner = format!("__Host-session=bad.signature; session={}", token(OWNER, ""));
    for (host, value) in [
        ("mso.example.com", "session=bad.signature".to_owned()),
        ("mso.example.com", forged),
        ("mso.example.com", invalid_then_owner),
        ("other.test", owner.clone()),
    ] {
        let reply = call(None, Method::GET, PATH, host, &[("cookie", &value)]).await;
        assert_eq!(reply.status, StatusCode::BAD_GATEWAY, "{host}: {value}");
        assert_eq!(reply.body, "");
        assert!(!reply.headers.contains_key("x-mso-native-handler"));
    }

    // Demo mode is 404 unavailable before authentication.
    env.set("NEXT_PUBLIC_OS_DEMO", Some("1"));
    for headers in [vec![], vec![("cookie", owner.as_str())]] {
        let reply = call(None, Method::GET, PATH, "mso.example.com", &headers).await;
        assert_error(&reply, StatusCode::NOT_FOUND, "unavailable", HANDLER_JSON);
    }
    env.set("NEXT_PUBLIC_OS_DEMO", None);

    // Origin configurations: null, configured, trailing dot and template fallback.
    env.set("OS_PUBLIC_ORIGIN", Some("https://example.com"));
    let unconfigured = call(
        None,
        Method::GET,
        PATH,
        "example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_error(
        &unconfigured,
        StatusCode::SERVICE_UNAVAILABLE,
        "viewer_unconfigured",
        HANDLER_JSON,
    );
    env.set("OS_PUBLIC_ORIGIN", Some("https://mso.example.com"));
    env.set(
        "CAMOUFOX_VIEWER_ORIGIN",
        Some("https://browser.example.net"),
    );
    let configured = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&configured.body).unwrap();
    assert_eq!(value["viewerOrigin"], "https://browser.example.net");
    let viewer_host = call(
        None,
        Method::GET,
        PATH,
        "browser.example.net",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(viewer_host.status, StatusCode::NOT_FOUND);
    assert_eq!(viewer_host.body, "Not Found");
    assert_eq!(
        viewer_host.headers["cache-control"],
        "no-store, no-transform"
    );
    assert_eq!(viewer_host.headers["cdn-cache-control"], "no-store");
    assert_marker(&viewer_host);
    env.set(
        "CAMOUFOX_VIEWER_ORIGIN",
        Some("https://CAMOUFOX.Example.COM."),
    );
    let dotted = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    let value: Value = serde_json::from_str(&dotted.body).unwrap();
    assert_eq!(value["viewerOrigin"], "https://camoufox.example.com.");
    env.set("CAMOUFOX_VIEWER_ORIGIN", None);
    env.set("OS_PUBLIC_ORIGIN", Some("https://localhost"));
    env.set(
        "NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE",
        Some("{id}.mso.example.com"),
    );
    let templated = call(None, Method::GET, PATH, "localhost", &[("cookie", &owner)]).await;
    let value: Value = serde_json::from_str(&templated.body).unwrap();
    assert_eq!(value["viewerOrigin"], "https://camoufox.mso.example.com");
    env.set("OS_PUBLIC_ORIGIN", None);
    env.set(
        "NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE",
        Some("mso.example.com"),
    );
    let no_template = call(None, Method::GET, PATH, "localhost", &[("cookie", &owner)]).await;
    assert_error(
        &no_template,
        StatusCode::SERVICE_UNAVAILABLE,
        "viewer_unconfigured",
        HANDLER_JSON,
    );
    env.set("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE", None);
    env.set("OS_PUBLIC_ORIGIN", Some("https://mso.example.com"));

    // parent_expires_at overrides, null fallback and invalid value failure.
    let parent_session = format!(
        "__Host-session={}",
        token(OWNER, r#","parent_expires_at":5000"#)
    );
    let parent = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &parent_session)],
    )
    .await;
    assert_eq!(parent.status, StatusCode::OK, "{}", parent.body);
    let value: Value = serde_json::from_str(&parent.body).unwrap();
    let ticket = value["viewerTicket"].as_str().unwrap();
    let raw = String::from_utf8(
        URL_SAFE_NO_PAD
            .decode(ticket.split_once('.').unwrap().0)
            .unwrap(),
    )
    .unwrap();
    let claims: Value = serde_json::from_str(&raw).unwrap();
    assert_eq!(claims["parent_expires_at"], 5000);
    assert_eq!(claims["expires_at"], 5000);
    let null_parent = format!(
        "__Host-session={}",
        token(OWNER, r#","parent_expires_at":null"#)
    );
    let null_reply = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &null_parent)],
    )
    .await;
    assert_eq!(null_reply.status, StatusCode::OK);
    let invalid_parent = format!(
        "__Host-session={}",
        token(OWNER, r#","parent_expires_at":"5000""#)
    );
    let invalid = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &invalid_parent)],
    )
    .await;
    assert_error(
        &invalid,
        StatusCode::INTERNAL_SERVER_ERROR,
        "Internal Server Error",
        ROUTER_JSON,
    );

    // A short signing secret cannot verify a real session: it is delegated.
    env.set("OS_SESSION_SECRET", Some("too-short-secret"));
    let short_secret = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(short_secret.status, StatusCode::BAD_GATEWAY);
    assert!(!short_secret.headers.contains_key("x-mso-native-handler"));
    env.set("OS_SESSION_SECRET", Some(SECRET));

    // Methods, CSRF, edge checks, Allow and viewer host handling.
    let post = call(
        None,
        Method::POST,
        PATH,
        "mso.example.com",
        &[("cookie", &owner), ("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_error(
        &post,
        StatusCode::METHOD_NOT_ALLOWED,
        "Method Not Allowed",
        ROUTER_JSON,
    );
    assert_eq!(post.headers["allow"], "GET, HEAD");
    let post_cross = call(
        None,
        Method::POST,
        PATH,
        "mso.example.com",
        &[("cookie", &owner), ("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_error(
        &post_cross,
        StatusCode::FORBIDDEN,
        "cross_origin_blocked",
        ROUTER_JSON,
    );
    let post_anon = call(None, Method::POST, PATH, "mso.example.com", &[]).await;
    assert_error(
        &post_anon,
        StatusCode::FORBIDDEN,
        "cross_origin_blocked",
        ROUTER_JSON,
    );
    let options = call(
        None,
        Method::OPTIONS,
        PATH,
        "mso.example.com",
        &[("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_error(
        &options,
        StatusCode::METHOD_NOT_ALLOWED,
        "Method Not Allowed",
        ROUTER_JSON,
    );
    assert_eq!(options.headers["allow"], "GET, HEAD");
    let put = call(
        None,
        Method::PUT,
        PATH,
        "mso.example.com",
        &[("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_error(
        &put,
        StatusCode::METHOD_NOT_ALLOWED,
        "Method Not Allowed",
        ROUTER_JSON,
    );
    assert_eq!(put.headers["allow"], "GET, HEAD");
    let delete_origin = call(
        None,
        Method::DELETE,
        PATH,
        "mso.example.com",
        &[("origin", "https://mso.example.com:443")],
    )
    .await;
    assert_error(
        &delete_origin,
        StatusCode::METHOD_NOT_ALLOWED,
        "Method Not Allowed",
        ROUTER_JSON,
    );
    assert_eq!(delete_origin.headers["allow"], "GET, HEAD");
    let trace = call(
        None,
        Method::TRACE,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(trace.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(trace.body, "");
    assert_eq!(trace.headers["cache-control"], "no-store");
    assert_eq!(trace.headers["connection"], "close");
    assert_marker(&trace);
    let absolute = call(
        None,
        Method::GET,
        &format!("http://mso.example.com{PATH}"),
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(absolute.status, StatusCode::BAD_REQUEST);
    assert_eq!(absolute.body, "");
    assert_eq!(absolute.headers["cache-control"], "no-store");
    assert_eq!(absolute.headers["connection"], "close");
    assert_marker(&absolute);
    let viewer_host = call(
        None,
        Method::GET,
        PATH,
        "camoufox.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(viewer_host.status, StatusCode::NOT_FOUND);
    assert_eq!(viewer_host.body, "Not Found");
    assert_eq!(
        viewer_host.headers["cache-control"],
        "no-store, no-transform"
    );
    assert_marker(&viewer_host);
    let viewer_post = call(
        None,
        Method::POST,
        PATH,
        "camoufox.example.com",
        &[("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(viewer_post.status, StatusCode::NOT_FOUND);
    assert_eq!(viewer_post.body, "Not Found");
    assert_marker(&viewer_post);

    // Unported neighbours stay on the fallback.
    for (method, target) in [
        (Method::GET, "/api/v1/camoufox/service"),
        (Method::POST, "/api/v1/camoufox/service"),
        (Method::GET, "/api/v1/camoufox/service/"),
        (Method::GET, "/api/v1/camoufox/session/extra"),
        (Method::GET, "/api/v1/camoufox/session//"),
        (Method::GET, "/api/v1/camoufox/sessionX"),
        (Method::GET, "/api/v1/camoufox"),
        (Method::GET, "/api/v1/camoufox/"),
    ] {
        let reply = call(None, method.clone(), target, "mso.example.com", &[]).await;
        assert_eq!(reply.status, StatusCode::NOT_FOUND, "{method} {target}");
        assert!(!reply.headers.contains_key("x-mso-native-handler"));
        let path = target.split('?').next().unwrap();
        assert_eq!(
            serde_json::from_str::<Value>(&reply.body).unwrap(),
            json!({"error":"not_ported","path":path,"owner":"bun"})
        );
    }

    // Repeated Cookie headers join in order; invalid-first and non-ASCII cookies fall back.
    let operator = cookie(OPERATOR);
    let repeated_ok = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", "theme=1"), ("cookie", &operator)],
    )
    .await;
    assert_eq!(repeated_ok.status, StatusCode::OK, "{}", repeated_ok.body);
    assert_marker(&repeated_ok);
    let repeated_bad_first = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[
            ("cookie", "__Host-session=bad.signature"),
            ("cookie", &operator),
        ],
    )
    .await;
    assert_eq!(repeated_bad_first.status, StatusCode::BAD_GATEWAY);
    assert!(!repeated_bad_first
        .headers
        .contains_key("x-mso-native-handler"));

    let state = Path::new(&home).join(".mso");
    let sessions = Arc::new(SessionSource::new(&state, None, |name| {
        std::env::var(name).ok()
    }));
    let runtime = Arc::new(RuntimeInfo::from_lookup(|_| None));
    let mut non_ascii_cookie = b"theme=\xe9; ".to_vec();
    non_ascii_cookie.extend_from_slice(operator.as_bytes());
    let non_ascii_req = Request::builder()
        .method(Method::GET)
        .uri(PATH)
        .header(header::HOST, "mso.example.com")
        .header(
            header::COOKIE,
            axum::http::HeaderValue::from_bytes(&non_ascii_cookie).unwrap(),
        )
        .body(Body::empty())
        .unwrap();
    let non_ascii_res = app(runtime.clone(), None, sessions.clone())
        .oneshot(non_ascii_req)
        .await
        .unwrap();
    assert_eq!(non_ascii_res.status(), StatusCode::BAD_GATEWAY);
    assert!(!non_ascii_res.headers().contains_key("x-mso-native-handler"));

    env.set("NEXT_PUBLIC_OS_DEMO", Some("1"));
    let demo_non_ascii_req = Request::builder()
        .method(Method::GET)
        .uri(PATH)
        .header(header::HOST, "mso.example.com")
        .header(
            header::COOKIE,
            axum::http::HeaderValue::from_bytes(&non_ascii_cookie).unwrap(),
        )
        .body(Body::empty())
        .unwrap();
    let demo_non_ascii_res = app(runtime, None, sessions)
        .oneshot(demo_non_ascii_req)
        .await
        .unwrap();
    assert_eq!(demo_non_ascii_res.status(), StatusCode::NOT_FOUND);
    assert_eq!(
        demo_non_ascii_res.headers()["x-mso-native-handler"],
        "camoufox_session"
    );
    env.set("NEXT_PUBLIC_OS_DEMO", None);

    let _ = fs::remove_dir_all(&home);
}
