//! `GET /api/memory` over the real router: owner-only authentication,
//! pinned owner memory reads, framework error parity and unported neighbours.

use std::{
    ffi::OsString,
    fs,
    io::Write,
    os::unix::fs::{symlink, PermissionsExt},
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
use ring::hmac;
use serde_json::{json, Value};
use tower::ServiceExt;

const SECRET: &str = "fixture-session-secret-for-owner-memory";
const OWNER: &str = "f1c70000-0000-4000-8000-000000000001";
const OPERATOR: &str = "f1c70000-0000-4000-8000-000000000002";
const VIEWER: &str = "f1c70000-0000-4000-8000-000000000003";
const REVOKED: &str = "f1c70000-0000-4000-8000-000000000004";
const PATH: &str = "/api/memory";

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

fn sign_with(payload: &str, secret: &str) -> String {
    let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("{encoded}.{signature}")
}

fn sign(payload: &str) -> String {
    sign_with(payload, SECRET)
}

fn token(device: &str, extra: &str) -> String {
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
    sign(&payload)
}

fn cookie(device: &str) -> String {
    format!("__Host-session={}", token(device, ""))
}

fn temp_home() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let home =
        std::env::temp_dir().join(format!("mso-owner-memory-{}-{nanos}", std::process::id()));
    materialize(&home).unwrap();
    fs::set_permissions(&home, fs::Permissions::from_mode(0o700)).unwrap();
    fs::set_permissions(home.join(".mso"), fs::Permissions::from_mode(0o700)).unwrap();
    home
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

fn assert_baseline(reply: &Reply) {
    assert_eq!(reply.headers["content-type"], "application/json");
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
    assert!(!reply.headers.contains_key("cache-control"));
    assert!(!reply.headers.contains_key("allow"));
    assert!(!reply.headers.contains_key("set-cookie"));
}

fn assert_marker(reply: &Reply) {
    assert_eq!(reply.headers["x-mso-native-handler"], "memory");
}

fn write_memory(home: &Path, raw: &[u8], mode: u32) -> PathBuf {
    let dir = home.join(".mso");
    let _ = fs::create_dir_all(&dir);
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    let file = dir.join("memory.json");
    let _ = fs::remove_file(&file);
    let mut handle = fs::File::create(&file).unwrap();
    handle.write_all(raw).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(mode)).unwrap();
    file
}

fn reset_memory(home: &Path) {
    let dir = home.join(".mso");
    let _ = fs::remove_file(dir.join("memory.json"));
    let _ = fs::remove_file(dir.join("memory.json.fixture"));
    let _ = fs::remove_file(dir.join("memory-target.json"));
    let _ = fs::remove_dir_all(dir.join("memory.json"));
}

#[tokio::test]
async fn owner_memory_contract() {
    let env = Env::new(&[
        "HOME",
        "MSO_HOME",
        "OS_MEMORY_STORE",
        "OS_DEVICE_STORE",
        "OS_PUBLIC_ORIGIN",
        "OS_SESSION_SECRET",
        "NEXT_PUBLIC_OS_DEMO",
        "OS_FS_WRITE_ROOTS",
        "VITEST",
    ]);
    let home = temp_home();
    let state = home.join(".mso");
    env.set("HOME", Some(home.to_str().unwrap()));
    env.set("MSO_HOME", None);
    env.set("OS_MEMORY_STORE", None);
    env.set("OS_DEVICE_STORE", None);
    env.set("OS_PUBLIC_ORIGIN", Some("https://mso.example.com"));
    env.set("OS_SESSION_SECRET", Some(SECRET));
    env.set("NEXT_PUBLIC_OS_DEMO", None);
    env.set("OS_FS_WRITE_ROOTS", None);
    env.set("VITEST", None);

    let owner = cookie(OWNER);
    let reply = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(reply.status, StatusCode::OK, "{}", reply.body);
    assert_eq!(reply.body, r#"{"memories":[]}"#);
    assert_marker(&reply);
    assert_baseline(&reply);
    for target in [format!("{PATH}/"), format!("{PATH}?x=1")] {
        let ok = call(
            None,
            Method::GET,
            &target,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(ok.status, StatusCode::OK, "{target}");
        assert_eq!(ok.body, r#"{"memories":[]}"#);
        assert_marker(&ok);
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
    assert_marker(&head);

    let legacy = format!("session={}", token(OWNER, ""));
    let valid_then_bad = format!("__Host-session={}; session=bad.signature", token(OWNER, ""));
    let cases = [
        ("anonymous", None, StatusCode::UNAUTHORIZED, "Unauthorized"),
        (
            "operator",
            Some(cookie(OPERATOR)),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        (
            "viewer",
            Some(cookie(VIEWER)),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        (
            "revoked",
            Some(cookie(REVOKED)),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        (
            "expired",
            Some(format!(
                "__Host-session={}",
                sign(&format!(
                    r#"{{"issued_at":1,"expires_at":2,"device_id":"{OWNER}","cookie_scope":"host","cookie_epoch":"fixture-epoch-0000"}}"#
                ))
            )),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        (
            "unknown device",
            Some(format!(
                "__Host-session={}",
                token("f1c70000-0000-4000-8000-000000000009", "")
            )),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        (
            "old epoch",
            Some(format!(
                "__Host-session={}",
                token(OWNER, r#","cookie_epoch":"old-epoch-00000000""#)
            )),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        (
            "wrong scope",
            Some(format!(
                "__Host-session={}",
                token(OWNER, r#","cookie_scope":"domain:example.com""#)
            )),
            StatusCode::UNAUTHORIZED,
            "Unauthorized",
        ),
        ("legacy owner", Some(legacy), StatusCode::OK, ""),
        ("valid then bad", Some(valid_then_bad), StatusCode::OK, ""),
    ];
    for (name, cookie_value, status, code) in cases {
        let headers: Vec<(&str, &str)> = cookie_value
            .as_deref()
            .map(|value| vec![("cookie", value)])
            .unwrap_or_default();
        let reply = call(None, Method::GET, PATH, "mso.example.com", &headers).await;
        assert_eq!(reply.status, status, "{name}");
        assert_marker(&reply);
        assert_baseline(&reply);
        if status == StatusCode::OK {
            assert_eq!(reply.body, r#"{"memories":[]}"#, "{name}");
        } else {
            assert_eq!(
                serde_json::from_str::<Value>(&reply.body).unwrap(),
                json!({"error": code}),
                "{name}"
            );
        }
    }

    let forged_payload = format!(
        r#"{{"issued_at":{},"expires_at":{},"device_id":"{OWNER}","cookie_scope":"host","cookie_epoch":"fixture-epoch-0000"}}"#,
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis()
            .saturating_sub(1000),
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis()
            + 3_600_000
    );
    for cookie_value in [
        "session=bad.signature".to_owned(),
        format!(
            "__Host-session={}",
            sign_with(&forged_payload, "another-secret-for-the-fixture-test")
        ),
        format!("__Host-session={}", token(OWNER, "{}")),
        format!("__Host-session=bad.signature; session={}", token(OWNER, "")),
    ] {
        let reply = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", &cookie_value)],
        )
        .await;
        assert_eq!(reply.status, StatusCode::BAD_GATEWAY, "{cookie_value}");
        assert!(!reply.headers.contains_key("x-mso-native-handler"));
    }
    let alternate = call(None, Method::GET, PATH, "other.test", &[("cookie", &owner)]).await;
    assert_eq!(alternate.status, StatusCode::BAD_GATEWAY);
    assert!(!alternate.headers.contains_key("x-mso-native-handler"));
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

    env.set("NEXT_PUBLIC_OS_DEMO", Some("1"));
    let demo = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(demo.status, StatusCode::UNAUTHORIZED);
    assert_eq!(demo.body, r#"{"error":"Unauthorized"}"#);
    assert_marker(&demo);
    env.set("NEXT_PUBLIC_OS_DEMO", None);

    // Valid projection, sorting, ties, duplicate keys and lone surrogates.
    let raw = r#"[{"id":"mem_a","text":"example","createdAt":7,"secret":"drop"},{"id":"mem_b","text":"\ud83e\uddea","createdAt":7},{"id":"mem_c","text":"\ud800","createdAt":-0},{"id":"mem_d","text":"x","createdAt":9007199254740991}]"#;
    write_memory(&home, raw.as_bytes(), 0o600);
    let sorted = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(sorted.status, StatusCode::OK, "{}", sorted.body);
    assert_eq!(
        sorted.body,
        r#"{"memories":[{"id":"mem_d","text":"x","createdAt":9007199254740991},{"id":"mem_a","text":"example","createdAt":7},{"id":"mem_b","text":"🧪","createdAt":7},{"id":"mem_c","text":"\ud800","createdAt":0}]}"#
    );
    write_memory(
        &home,
        br#"[{"id":"mem_a","text":"first","text":"last","createdAt":7.0}]"#,
        0o600,
    );
    let duplicate = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(
        duplicate.body,
        r#"{"memories":[{"id":"mem_a","text":"last","createdAt":7}]}"#
    );
    let mut invalid_utf8 = b"[{\"id\":\"mem_a\",\"text\":\"a".to_vec();
    invalid_utf8.push(0xff);
    invalid_utf8.extend_from_slice(b"b\",\"createdAt\":1}]");
    write_memory(&home, &invalid_utf8, 0o600);
    let lossy = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(
        lossy.body,
        "{\"memories\":[{\"id\":\"mem_a\",\"text\":\"a\u{fffd}b\",\"createdAt\":1}]}"
    );

    // Exact byte limit and malformed/oversize/unsafe stores return framework 500.
    let mut exact = b"[]".to_vec();
    exact.resize(2 * 1024 * 1024, b' ');
    write_memory(&home, &exact, 0o600);
    let boundary = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(boundary.status, StatusCode::OK);
    assert_eq!(boundary.body, r#"{"memories":[]}"#);

    let malformed = [
        ("empty file", Vec::new()),
        ("corrupt JSON", b"{".to_vec()),
        ("invalid UTF-8", vec![0xff]),
        ("null store", b"null".to_vec()),
        ("object store", b"{}".to_vec()),
        ("oversized file", vec![b' '; 2 * 1024 * 1024 + 1]),
        (
            "oversized collection",
            format!(
                "[{}]",
                vec![r#"{"id":"mem_a","text":"x","createdAt":1}"#; 1001].join(",")
            )
            .into_bytes(),
        ),
        ("bad row", br#"[null]"#.to_vec()),
        (
            "bad id",
            br#"[{"id":"mem_a/","text":"x","createdAt":1}]"#.to_vec(),
        ),
        (
            "bad text",
            format!(
                r#"[{{"id":"mem_a","text":"{}","createdAt":1}}]"#,
                "🧪".repeat(251)
            )
            .into_bytes(),
        ),
        (
            "bad createdAt",
            br#"[{"id":"mem_a","text":"x","createdAt":9007199254740992}]"#.to_vec(),
        ),
    ];
    for (name, raw) in malformed {
        write_memory(&home, &raw, 0o600);
        let reply = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(reply.status, StatusCode::INTERNAL_SERVER_ERROR, "{name}");
        assert_eq!(reply.body, r#"{"error":"Internal Server Error"}"#, "{name}");
        assert_marker(&reply);
        assert_baseline(&reply);
    }
    write_memory(
        &home,
        br#"[{"id":"mem_a","text":"x","createdAt":1}]"#,
        0o644,
    );
    let unsafe_mode = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(unsafe_mode.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(unsafe_mode.body, r#"{"error":"Internal Server Error"}"#);

    reset_memory(&home);
    let target = state.join("memory-target.json");
    fs::write(&target, br#"[{"id":"mem_a","text":"x","createdAt":1}]"#).unwrap();
    fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).unwrap();
    symlink(&target, state.join("memory.json")).unwrap();
    let linked = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(linked.status, StatusCode::INTERNAL_SERVER_ERROR);
    reset_memory(&home);
    fs::create_dir(state.join("memory.json")).unwrap();
    let directory = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(directory.status, StatusCode::INTERNAL_SERVER_ERROR);
    fs::remove_dir(state.join("memory.json")).unwrap();
    let file = write_memory(
        &home,
        br#"[{"id":"mem_a","text":"x","createdAt":1}]"#,
        0o600,
    );
    let sibling = state.join("memory.json.fixture");
    fs::hard_link(&file, &sibling).unwrap();
    let hardlink = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(hardlink.status, StatusCode::INTERNAL_SERVER_ERROR);
    reset_memory(&home);
    let missing = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(missing.status, StatusCode::OK);
    assert_eq!(missing.body, r#"{"memories":[]}"#);

    // Store path overrides, missing parent creation and unsafe parents.
    let custom = home.join("custom-memory.json");
    fs::write(&custom, br#"[{"id":"mem_a","text":"home","createdAt":1}]"#).unwrap();
    fs::set_permissions(&custom, fs::Permissions::from_mode(0o600)).unwrap();
    env.set("OS_MEMORY_STORE", Some("~/custom-memory.json"));
    let home_override = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(
        home_override.status,
        StatusCode::OK,
        "{}",
        home_override.body
    );
    assert!(home_override.body.contains(r#""text":"home""#));
    fs::remove_file(&custom).unwrap();
    let home_missing = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(home_missing.status, StatusCode::OK);
    assert_eq!(home_missing.body, r#"{"memories":[]}"#);

    let new_parent = home.join("new-owner-store");
    let new_file = new_parent.join("memory.json");
    let _ = fs::remove_dir_all(&new_parent);
    env.set("OS_MEMORY_STORE", Some(new_file.to_str().unwrap()));
    let viewer_first = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &cookie(VIEWER))],
    )
    .await;
    assert_eq!(viewer_first.status, StatusCode::UNAUTHORIZED);
    assert!(!new_parent.exists());
    let created = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(created.status, StatusCode::OK);
    assert_eq!(created.body, r#"{"memories":[]}"#);
    assert!(new_parent.is_dir());
    assert!(!new_file.exists());
    assert_eq!(
        fs::metadata(&new_parent).unwrap().permissions().mode() & 0o077,
        0
    );

    env.set("OS_MEMORY_STORE", Some("relative-memory.json"));
    let relative = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(relative.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(relative.body, r#"{"error":"Internal Server Error"}"#);

    let unsafe_parent = home.join("unsafe-parent");
    fs::create_dir_all(&unsafe_parent).unwrap();
    let unsafe_file = unsafe_parent.join("memory.json");
    fs::write(
        &unsafe_file,
        br#"[{"id":"mem_a","text":"x","createdAt":1}]"#,
    )
    .unwrap();
    fs::set_permissions(&unsafe_file, fs::Permissions::from_mode(0o600)).unwrap();
    fs::set_permissions(&unsafe_parent, fs::Permissions::from_mode(0o777)).unwrap();
    env.set("OS_MEMORY_STORE", Some(unsafe_file.to_str().unwrap()));
    let group_writable = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(group_writable.status, StatusCode::INTERNAL_SERVER_ERROR);

    let real = home.join("memory-real");
    fs::create_dir_all(&real).unwrap();
    fs::set_permissions(&real, fs::Permissions::from_mode(0o700)).unwrap();
    let real_file = real.join("memory.json");
    fs::write(&real_file, br#"[{"id":"mem_a","text":"x","createdAt":1}]"#).unwrap();
    fs::set_permissions(&real_file, fs::Permissions::from_mode(0o600)).unwrap();
    let link = home.join("memory-link");
    symlink("memory-real", &link).unwrap();
    let linked_file = link.join("memory.json");
    env.set("OS_MEMORY_STORE", Some(linked_file.to_str().unwrap()));
    let symlink_parent = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(symlink_parent.status, StatusCode::INTERNAL_SERVER_ERROR);
    env.set("OS_MEMORY_STORE", None);

    // Method, CSRF, edge, Allow and unported routes.
    let put = call(
        None,
        Method::PUT,
        PATH,
        "mso.example.com",
        &[("cookie", &owner), ("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(put.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(put.headers["allow"], "GET, HEAD, POST, DELETE");
    assert_marker(&put);
    let options = call(
        None,
        Method::OPTIONS,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(options.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(options.headers["allow"], "GET, HEAD, POST, DELETE");
    let patch = call(
        None,
        Method::PATCH,
        PATH,
        "mso.example.com",
        &[("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(patch.status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_str::<Value>(&patch.body).unwrap(),
        json!({"error":"cross_origin_blocked"})
    );
    assert_marker(&patch);
    for (method, expected) in [(Method::POST, 404), (Method::DELETE, 404)] {
        let cross = call(
            None,
            method.clone(),
            PATH,
            "mso.example.com",
            &[("sec-fetch-site", "cross-site")],
        )
        .await;
        assert_eq!(cross.status, StatusCode::FORBIDDEN);
        let same_origin = call(
            None,
            method.clone(),
            PATH,
            "mso.example.com",
            &[("cookie", &owner), ("sec-fetch-site", "same-origin")],
        )
        .await;
        assert_eq!(same_origin.status, expected, "{method}");
        assert!(!same_origin.headers.contains_key("x-mso-native-handler"));
        assert_eq!(
            serde_json::from_str::<Value>(&same_origin.body).unwrap(),
            json!({"error":"not_ported","path":PATH,"owner":"bun"})
        );
        let cookie_only = call(
            None,
            method.clone(),
            PATH,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(cookie_only.status, 404, "{method} cookie");
    }
    let trace = call(
        None,
        Method::TRACE,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(trace.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(trace.headers["cache-control"], "no-store");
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
    assert_eq!(absolute.headers["cache-control"], "no-store");
    assert_marker(&absolute);
    let head_missing = call(
        None,
        Method::HEAD,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(head_missing.status, StatusCode::OK);
    assert_eq!(head_missing.body, "");
    write_memory(&home, b"{", 0o600);
    let head_error = call(
        None,
        Method::HEAD,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(head_error.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(head_error.body, "");
    assert_marker(&head_error);
    for target in [
        "/api/memory//",
        "/api/memory/extra",
        "/api/memoryX",
        "/api/threads",
        "/api/threads/",
    ] {
        let unported = call(
            None,
            Method::GET,
            target,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(unported.status, StatusCode::NOT_FOUND, "{target}");
        assert!(!unported.headers.contains_key("x-mso-native-handler"));
        assert_eq!(
            serde_json::from_str::<Value>(&unported.body).unwrap(),
            json!({"error":"not_ported","path":target,"owner":"bun"})
        );
    }

    let _ = fs::remove_dir_all(&home);
}
