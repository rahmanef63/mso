//! `GET /api/v1/agent-profiles` over the real router: owner-only authentication,
//! pinned profile-store reads, tolerant config reads and unported neighbours.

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

const SECRET: &str = "fixture-session-secret-for-agent-profiles";
const OWNER: &str = "f1c70000-0000-4000-8000-000000000001";
const OPERATOR: &str = "f1c70000-0000-4000-8000-000000000002";
const VIEWER: &str = "f1c70000-0000-4000-8000-000000000003";
const REVOKED: &str = "f1c70000-0000-4000-8000-000000000004";
const PATH: &str = "/api/v1/agent-profiles";
const PROFILE_ID: &str = "profile_00000000-0000-4000-8000-000000000001";
const TIME: &str = "2027-01-02T00:00:00.000Z";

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

fn sign(payload: &str) -> String {
    let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let key = hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("{encoded}.{signature}")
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

fn hash(principal: &str) -> String {
    use ring::digest::{digest, SHA256};
    use std::fmt::Write;
    let mut out = String::new();
    for byte in digest(&SHA256, principal.as_bytes()).as_ref() {
        write!(out, "{byte:02x}").unwrap();
    }
    out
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

fn valid_store_json() -> String {
    let config = r#"{"name":"Reader","avatar":"RR","instructions":"Inspect the requested repository.","runtime":"mso-readonly","model":{"provider":"owner-provider","model":"exact/model"},"tools":["fs_read"]}"#;
    format!(
        r#"{{"version":1,"revision":1,"defaultProfileId":"{PROFILE_ID}","profiles":[{{"id":"{PROFILE_ID}","owner":"web:{OWNER}","revision":1,"createdAt":"{TIME}","updatedAt":"{TIME}","enabled":true,"config":{config},"history":[{{"revision":1,"at":"{TIME}","actor":"web:{OWNER}","action":"create","reason":"Created fixture profile","config":{config},"enabled":true}}]}}]}}"#
    )
}

fn profile_file(home: &Path) -> PathBuf {
    home.join(".mso/agent-profiles")
        .join(format!("{}.json", hash(&format!("web:{OWNER}"))))
}

fn write_profile(home: &Path, raw: &str, mode: u32) -> PathBuf {
    let root = home.join(".mso/agent-profiles");
    fs::create_dir_all(&root).unwrap();
    fs::set_permissions(&root, fs::Permissions::from_mode(0o700)).unwrap();
    let file = profile_file(home);
    let _ = fs::remove_file(&file);
    let mut handle = fs::File::create(&file).unwrap();
    handle.write_all(raw.as_bytes()).unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(mode)).unwrap();
    file
}

fn temp_home() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let home =
        std::env::temp_dir().join(format!("mso-agent-profiles-{}-{nanos}", std::process::id()));
    materialize(&home).unwrap();
    fs::set_permissions(home.join(".mso"), fs::Permissions::from_mode(0o700)).unwrap();
    home
}

#[tokio::test]
async fn agent_profiles_contract() {
    let env = Env::new(&[
        "HOME",
        "MSO_HOME",
        "OS_AGENT_PROFILES_DIR",
        "OS_CONFIG_STORE",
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
    env.set("OS_AGENT_PROFILES_DIR", None);
    env.set("OS_CONFIG_STORE", None);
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
    assert_eq!(reply.headers["x-mso-native-handler"], "agent_profiles");
    assert_eq!(reply.headers["cache-control"], "private, no-store");
    assert_eq!(reply.headers["content-type"], "application/json");
    assert_eq!(reply.headers["x-content-type-options"], "nosniff");
    let body: Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(body["store"]["profiles"], json!([]));
    assert_eq!(
        body["selectedModel"],
        json!({"provider":"anthropic","model":"claude-opus-4-8"})
    );
    let names: Vec<&str> = body["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|row| row["name"].as_str().unwrap())
        .collect();
    assert_eq!(
        names,
        [
            "fs_list",
            "fs_read",
            "fs_search",
            "fs_usage",
            "project_capabilities",
            "project_candidate_search",
            "projects_list",
            "project_get",
            "vps_status"
        ]
    );
    assert!(body["tools"][0]["description"]
        .as_str()
        .unwrap()
        .starts_with("List a directory on the VPS."));

    // Trailing slash, query and HEAD body handling.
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
        assert_eq!(ok.headers["x-mso-native-handler"], "agent_profiles");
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
    assert_eq!(head.headers["x-mso-native-handler"], "agent_profiles");

    // Authentication and role distinctions.
    let cases = [
        ("anonymous", None, StatusCode::UNAUTHORIZED, "unauthorized"),
        (
            "operator",
            Some(cookie(OPERATOR)),
            StatusCode::FORBIDDEN,
            "profile_owner_required",
        ),
        (
            "viewer",
            Some(cookie(VIEWER)),
            StatusCode::FORBIDDEN,
            "profile_owner_required",
        ),
        (
            "revoked",
            Some(cookie(REVOKED)),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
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
            "unauthorized",
        ),
        (
            "unknown device",
            Some(format!(
                "__Host-session={}",
                token("f1c70000-0000-4000-8000-000000000009", "")
            )),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            "old epoch",
            Some(format!(
                "__Host-session={}",
                token(OWNER, r#","cookie_epoch":"old-epoch-00000000""#)
            )),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            "wrong scope",
            Some(format!(
                "__Host-session={}",
                token(OWNER, r#","cookie_scope":"domain:example.com""#)
            )),
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
    ];
    for (name, cookie_value, status, code) in cases {
        let headers: Vec<(&str, &str)> = cookie_value
            .as_deref()
            .map(|value| vec![("cookie", value)])
            .unwrap_or_default();
        let reply = call(None, Method::GET, PATH, "mso.example.com", &headers).await;
        assert_eq!(reply.status, status, "{name}");
        assert_eq!(
            reply.headers["cache-control"], "private, no-store",
            "{name}"
        );
        let value: Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(value, json!({"error": code}), "{name}");
    }

    // Uncertain cookies fail closed, unmarked, when Bun is absent.
    let uncertain = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", "session=bad.signature")],
    )
    .await;
    assert_eq!(uncertain.status, StatusCode::BAD_GATEWAY);
    assert!(!uncertain.headers.contains_key("x-mso-native-handler"));

    // Store validation, permissions, missing/corrupt/empty/symlink and config variants.
    env.set("OS_CONFIG_STORE", None);
    let file = write_profile(&home, &valid_store_json(), 0o600);
    let stored = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(stored.status, StatusCode::OK);
    let stored_body: Value = serde_json::from_str(&stored.body).unwrap();
    assert_eq!(stored_body["store"]["profiles"][0]["id"], PROFILE_ID);
    assert!(stored_body["store"]["profiles"][0]["config"]
        .get("acp")
        .is_none());
    assert_eq!(
        stored_body["selectedModel"],
        json!({"provider":"anthropic","model":"claude-opus-4-8"})
    );
    fs::write(
        state.join("config.json"),
        r#"{"provider":"openai","model":"","keys":{"anthropic":"credential-never-in-catalog"}}"#,
    )
    .unwrap();
    let configured = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(configured.status, StatusCode::OK);
    assert!(!configured.body.contains("credential-never-in-catalog"));
    assert_eq!(
        serde_json::from_str::<Value>(&configured.body).unwrap()["selectedModel"],
        json!({"provider":"openai","model":"gpt-4o"})
    );
    fs::write(state.join("config.json"), "{").unwrap();
    let corrupt_config = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(
        serde_json::from_str::<Value>(&corrupt_config.body).unwrap()["selectedModel"],
        json!({"provider":"anthropic","model":"claude-opus-4-8"})
    );

    for (name, mode, raw, status, code) in [
        (
            "unsafe mode",
            0o644,
            valid_store_json(),
            500,
            "profile_store_unsafe_permissions",
        ),
        (
            "empty file",
            0o600,
            String::new(),
            500,
            "profile_store_invalid_shape",
        ),
        (
            "corrupt JSON",
            0o600,
            "{".to_owned(),
            500,
            "profile_store_unavailable",
        ),
        (
            "null",
            0o600,
            "null".to_owned(),
            400,
            "profile_object_required",
        ),
        (
            "wrong version",
            0o600,
            json!({"version":2,"revision":0,"defaultProfileId":null,"profiles":[]}).to_string(),
            500,
            "invalid_profile_store",
        ),
    ] {
        write_profile(&home, &raw, mode);
        let reply = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", &owner)],
        )
        .await;
        assert_eq!(reply.status, status, "{name}: {}", reply.body);
        assert_eq!(
            serde_json::from_str::<Value>(&reply.body).unwrap(),
            json!({"error": code}),
            "{name}"
        );
    }
    let target = state.join("profile-target.json");
    fs::write(&target, valid_store_json()).unwrap();
    fs::set_permissions(&target, fs::Permissions::from_mode(0o600)).unwrap();
    let _ = fs::remove_file(&file);
    symlink(&target, &file).unwrap();
    let linked = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(linked.status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(
        serde_json::from_str::<Value>(&linked.body).unwrap(),
        json!({"error":"profile_store_unavailable"})
    );
    let _ = fs::remove_file(&file);
    let missing = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(missing.status, StatusCode::OK);
    assert_eq!(
        serde_json::from_str::<Value>(&missing.body).unwrap()["store"]["profiles"],
        json!([])
    );

    // Method, CSRF, edge, Allow and unported routes.
    let put = call(
        None,
        Method::PUT,
        PATH,
        "mso.example.com",
        &[("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(put.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(put.headers["allow"], "GET, HEAD, POST");
    assert_eq!(put.headers["x-mso-native-handler"], "agent_profiles");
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
    let post = call(
        None,
        Method::POST,
        PATH,
        "mso.example.com",
        &[("cookie", &owner), ("sec-fetch-site", "same-origin")],
    )
    .await;
    assert_eq!(post.status, StatusCode::NOT_FOUND);
    assert!(!post.headers.contains_key("x-mso-native-handler"));
    assert_eq!(
        serde_json::from_str::<Value>(&post.body).unwrap(),
        json!({"error":"not_ported","path":PATH,"owner":"bun"})
    );
    let trace = call(
        None,
        Method::TRACE,
        PATH,
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(trace.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(trace.headers["x-mso-native-handler"], "agent_profiles");
    let absolute = call(
        None,
        Method::GET,
        &format!("http://mso.example.com{PATH}"),
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(absolute.status, StatusCode::BAD_REQUEST);
    let viewer_host = call(
        None,
        Method::GET,
        PATH,
        "camoufox.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(viewer_host.status, StatusCode::NOT_FOUND);
    assert_eq!(
        viewer_host.headers["x-mso-native-handler"],
        "agent_profiles"
    );
    let browser = call(
        None,
        Method::GET,
        "/api/v1/agent-profiles/browser",
        "mso.example.com",
        &[("cookie", &owner)],
    )
    .await;
    assert_eq!(browser.status, StatusCode::NOT_FOUND);
    assert!(!browser.headers.contains_key("x-mso-native-handler"));
    assert_eq!(
        serde_json::from_str::<Value>(&browser.body).unwrap()["error"],
        "not_ported"
    );

    let _ = fs::remove_dir_all(&home);
}
