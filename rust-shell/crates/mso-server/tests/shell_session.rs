//! `GET /api/v1/shell-apps/[id]/session` over the real router: registry admission,
//! owner-only authentication, ticket signing and fail-closed edges.

use std::{
    ffi::OsString,
    fs,
    io::{Read, Write},
    net::TcpListener,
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
use mso_shell_core::origin::parse_loopback_origin;
use ring::hmac;
use serde_json::{json, Value};
use tower::ServiceExt;

const SECRET: &str = "fixture-session-secret-for-axum-tests";
const OWNER: &str = "f1c70000-0000-4000-8000-000000000001";
const VIEWER: &str = "f1c70000-0000-4000-8000-000000000003";
const REVOKED: &str = "f1c70000-0000-4000-8000-000000000004";
const APP: &str = r#"{"id":"vault","title":"Vault","origin":"https://vault.test","startPath":"/launch/one","renderer":"iframe","presentation":"inline","environment":"production","placements":["shell"],"sessionUpstream":"http://127.0.0.1:9131"}"#;
const PATH: &str = "/api/v1/shell-apps/vault/session";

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

fn sign(secret: &str, payload: &str) -> String {
    let encoded = URL_SAFE_NO_PAD.encode(payload.as_bytes());
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("{encoded}.{signature}")
}

fn payload(device: &str, extra: &str) -> String {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis();
    format!(
        r#"{{"issued_at":{},"expires_at":{},"device_id":"{}","cookie_scope":"host","cookie_epoch":"fixture-epoch-0000"{}}}"#,
        now - 1000,
        now + 3_600_000,
        device,
        extra
    )
}

fn token(device: &str, extra: &str) -> String {
    sign(SECRET, &payload(device, extra))
}

fn owner_cookie() -> String {
    format!("__Host-session={}", token(OWNER, ""))
}

async fn call(
    bun: BunOrigin,
    method: Method,
    target: &str,
    host: &str,
    extra: &[(&str, &str)],
) -> Reply {
    let state = std::env::var("HOME").unwrap().to_owned() + "/.mso";
    let sessions = SessionSource::new(Path::new(&state), None, |name| std::env::var(name).ok());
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

fn assert_shell_headers(reply: &Reply) {
    assert_eq!(reply.headers["cache-control"], "no-store, no-transform");
    assert_eq!(reply.headers["cdn-cache-control"], "no-store");
    assert_eq!(reply.headers["cloudflare-cdn-cache-control"], "no-store");
    assert_eq!(reply.headers["referrer-policy"], "no-referrer");
    assert_eq!(reply.headers["x-content-type-options"], "nosniff");
    assert_eq!(
        reply.headers["strict-transport-security"],
        "max-age=31536000"
    );
    assert_eq!(
        reply.headers["x-robots-tag"],
        "noindex, nofollow, noarchive"
    );
    assert!(reply.headers.contains_key("permissions-policy"));
}

fn mock_bun() -> (BunOrigin, std::thread::JoinHandle<String>) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = format!("http://{}", listener.local_addr().unwrap());
    let served = std::thread::spawn(move || {
        let (mut stream, _) = listener.accept().unwrap();
        let mut seen = Vec::new();
        let mut buffer = [0u8; 2048];
        while !seen.ends_with(b"\r\n\r\n") {
            let read = stream.read(&mut buffer).unwrap();
            if read == 0 {
                break;
            }
            seen.extend_from_slice(&buffer[..read]);
        }
        stream
            .write_all(
                b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"from\":\"bun\"}",
            )
            .unwrap();
        String::from_utf8(seen).unwrap()
    });
    (Some(parse_loopback_origin(&origin).unwrap()), served)
}

fn temp_home() -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let home =
        std::env::temp_dir().join(format!("mso-shell-session-{}-{nanos}", std::process::id()));
    materialize(&home).unwrap();
    home
}

fn read_small(path: &Path) -> Option<String> {
    let mut file = fs::File::open(path).ok()?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes).ok()?;
    String::from_utf8(bytes).ok()
}

#[tokio::test]
async fn shell_app_session_contract() {
    let env = Env::new(&[
        "HOME",
        "MSO_HOME",
        "MSO_SURFACE_APPS_JSON",
        "MSO_SURFACE_APPS_FILE",
        "OS_PUBLIC_ORIGIN",
        "OS_SESSION_SECRET",
        "PORT",
        "NEXT_PUBLIC_OS_DEMO",
    ]);
    let home = temp_home();
    let state = home.join(".mso");
    let registry = state.join("surface-apps.json");
    let registry_json = format!("[{APP}]");
    env.set("HOME", Some(home.to_str().unwrap()));
    env.set("MSO_HOME", None);
    env.set("MSO_SURFACE_APPS_JSON", Some(&registry_json));
    env.set("MSO_SURFACE_APPS_FILE", None);
    env.set("OS_PUBLIC_ORIGIN", Some("https://mso.example.com"));
    env.set("OS_SESSION_SECRET", Some(SECRET));
    env.set("PORT", Some("4005"));
    env.set("NEXT_PUBLIC_OS_DEMO", None);

    // Happy path: JSON ticket signed over the verified payload in JavaScript key order.
    let reply = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(
        reply.status,
        StatusCode::OK,
        "{} {:?}",
        reply.body,
        reply.headers
    );
    assert_eq!(reply.headers["content-type"], "application/json");
    assert_eq!(reply.headers["x-mso-native-handler"], "shell_app_session");
    assert_shell_headers(&reply);
    let body: Value = serde_json::from_str(&reply.body).unwrap();
    assert_eq!(body["origin"], "https://vault.test");
    let ticket = body["ticket"].as_str().unwrap();
    let (encoded, signature) = ticket.split_once('.').unwrap();
    let key = format!("shell-app:vault:https://vault.test:ticket:{SECRET}");
    let key = hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes());
    assert_eq!(
        signature,
        URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()))
    );
    let claims = String::from_utf8(URL_SAFE_NO_PAD.decode(encoded).unwrap()).unwrap();
    assert!(claims.starts_with(r#"{"issued_at":"#));
    assert!(claims.contains(r#","expires_at":"#));
    assert!(claims.contains(r#","device_id":"f1c70000-0000-4000-8000-000000000001","cookie_scope":"host","cookie_epoch":"fixture-epoch-0000","parent_expires_at":"#));
    let parsed: Value = serde_json::from_str(&claims).unwrap();
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis() as i64;
    let expires = parsed["expires_at"].as_i64().unwrap();
    let parent = parsed["parent_expires_at"].as_i64().unwrap();
    assert!(expires < parent);
    assert!(expires <= now + 60_000 && expires >= now + 59_000);

    // HEAD, trailing slash and redirect fragment behavior.
    let head = call(
        None,
        Method::HEAD,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(head.status, StatusCode::OK);
    assert_eq!(head.body, "");
    assert_eq!(head.headers["x-mso-native-handler"], "shell_app_session");
    let slash = call(
        None,
        Method::GET,
        &format!("{PATH}/"),
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(slash.status, StatusCode::OK);
    let redirect = call(
        None,
        Method::GET,
        &format!("{PATH}?redirect=1&url=https://evil.test"),
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(redirect.status, StatusCode::FOUND);
    assert_eq!(redirect.body, "");
    assert!(!redirect.headers.contains_key(header::CONTENT_TYPE));
    assert_shell_headers(&redirect);
    let location = redirect.headers["location"].to_str().unwrap();
    assert!(location.starts_with("https://vault.test/launch/one#app_ticket="));
    let redirect_ticket = location.split_once("#app_ticket=").unwrap().1;
    let (redirect_encoded, redirect_sig) = redirect_ticket.split_once('.').unwrap();
    assert_eq!(
        redirect_sig,
        URL_SAFE_NO_PAD.encode(hmac::sign(&key, redirect_encoded.as_bytes()))
    );
    for (query, is_redirect) in [
        ("?redirect=0", false),
        ("?redirect=true", false),
        ("?redirect=1&redirect=0", true),
        ("?x=1&redirect=%31", true),
        ("?redirect=1%20", false),
    ] {
        let reply = call(
            None,
            Method::GET,
            &format!("{PATH}{query}"),
            "mso.example.com",
            &[("cookie", &owner_cookie())],
        )
        .await;
        assert_eq!(
            reply.status,
            if is_redirect {
                StatusCode::FOUND
            } else {
                StatusCode::OK
            },
            "{query}"
        );
    }

    // Auth refusals: owner only, live device and cookie generation.
    for (extra, status, error) in [
        (vec![], StatusCode::UNAUTHORIZED, "unauthorized"),
        (
            vec![("cookie", format!("__Host-session={}", token(VIEWER, "")))],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![("cookie", format!("__Host-session={}", token(REVOKED, "")))],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![(
                "cookie",
                format!("__Host-session={}", token(OWNER, r#","expires_at":1"#)),
            )],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![(
                "cookie",
                format!(
                    "__Host-session={}",
                    token(OWNER, r#","cookie_epoch":"old-epoch-00000000""#)
                ),
            )],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![(
                "cookie",
                format!(
                    "__Host-session={}",
                    token(OWNER, r#","cookie_scope":"domain:example.com""#)
                ),
            )],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![(
                "cookie",
                format!(
                    "__Host-session={}",
                    token("f1c70000-0000-4000-8000-000000000009", "")
                ),
            )],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![("authorization", "Bearer fixture".to_owned())],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
        (
            vec![("x-mso-native-authorized", PATH.to_owned())],
            StatusCode::UNAUTHORIZED,
            "unauthorized",
        ),
    ] {
        let owned: Vec<(&str, &str)> = extra.iter().map(|(k, v)| (*k, v.as_str())).collect();
        let reply = call(None, Method::GET, PATH, "mso.example.com", &owned).await;
        assert_eq!(reply.status, status);
        assert_eq!(reply.headers["x-mso-native-handler"], "shell_app_session");
        let body: Value = serde_json::from_str(&reply.body).unwrap();
        assert_eq!(body["error"], error);
    }
    let mixed = format!(
        "__Host-session={}; session={}",
        token(VIEWER, ""),
        token(OWNER, "")
    );
    let first = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &mixed)],
    )
    .await;
    assert_eq!(first.status, StatusCode::UNAUTHORIZED);
    let good_first = format!(
        "__Host-session={}; session={}",
        token(OWNER, ""),
        token(VIEWER, "")
    );
    let second = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &good_first)],
    )
    .await;
    assert_eq!(second.status, StatusCode::OK);
    let expired_then_good = format!(
        "__Host-session={}; session={}",
        token(OWNER, r#","expires_at":1"#),
        token(OWNER, "")
    );
    let fallback_cookie = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &expired_then_good)],
    )
    .await;
    assert_eq!(fallback_cookie.status, StatusCode::OK);
    let plain = format!("session={}", token(OWNER, ""));
    let plain_reply = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &plain)],
    )
    .await;
    assert_eq!(plain_reply.status, StatusCode::OK);

    // Uncertain signatures fail closed without Bun and pass through when a Bun origin exists.
    for cookie in [
        "session=a.b".to_owned(),
        format!("session={}", sign(SECRET, &payload(OWNER, "")) + "x"),
    ] {
        let offline = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", &cookie)],
        )
        .await;
        assert_eq!(offline.status, StatusCode::BAD_GATEWAY);
        assert!(!offline.headers.contains_key("x-mso-native-handler"));
        assert_eq!(offline.body, "");
    }
    let (bun, served) = mock_bun();
    let forwarded = call(
        bun,
        Method::GET,
        &format!("{PATH}?redirect=1"),
        "mso.example.com",
        &[("cookie", "session=a.b")],
    )
    .await;
    assert_eq!(forwarded.status, StatusCode::OK);
    assert_eq!(forwarded.body, r#"{"from":"bun"}"#);
    assert!(!forwarded.headers.contains_key("x-mso-native-handler"));
    assert_eq!(forwarded.headers["cache-control"], "no-store, no-transform");
    let seen = served.join().unwrap();
    assert!(seen.starts_with(&format!("GET {PATH}?redirect=1 HTTP/1.1\r\n")));
    assert!(seen.contains("Cookie: session=a.b\r\n"));

    // Unknown, non-session, ambiguous and demo apps stop before auth.
    let app_value: Value = serde_json::from_str(APP).unwrap();
    let mut duplicate = app_value.clone();
    duplicate["id"] = json!("second");
    let mut without_upstream = app_value.clone();
    without_upstream
        .as_object_mut()
        .unwrap()
        .remove("sessionUpstream");
    let mut same_port = app_value.clone();
    same_port["sessionUpstream"] = json!("http://127.0.0.1:4005");
    let mut cockpit_port = app_value.clone();
    cockpit_port["origin"] = json!("https://mso.example.com:9443");
    let variants = [
        (
            registry_json.clone(),
            "/api/v1/shell-apps/missing/session".to_owned(),
        ),
        (json!([without_upstream]).to_string(), PATH.to_owned()),
        (json!([same_port]).to_string(), PATH.to_owned()),
        (
            json!([app_value.clone(), duplicate]).to_string(),
            PATH.to_owned(),
        ),
        (json!([cockpit_port]).to_string(), PATH.to_owned()),
        (registry_json.clone(), format!("{PATH}/extra")),
    ];
    for (registry_json, target) in variants {
        env.set("MSO_SURFACE_APPS_JSON", Some(&registry_json));
        let reply = call(
            None,
            Method::GET,
            &target,
            "mso.example.com",
            &[("cookie", &owner_cookie())],
        )
        .await;
        if target.ends_with("/extra") {
            assert_eq!(reply.status, StatusCode::NOT_FOUND);
            assert_eq!(
                serde_json::from_str::<Value>(&reply.body).unwrap()["error"],
                "not_ported"
            );
        } else {
            assert_eq!(reply.status, StatusCode::NOT_FOUND, "{target}");
            assert_eq!(reply.headers["x-mso-native-handler"], "shell_app_session");
            let body: Value = serde_json::from_str(&reply.body).unwrap();
            assert_eq!(body["error"], "unavailable");
            assert_shell_headers(&reply);
        }
    }
    env.set("MSO_SURFACE_APPS_JSON", Some(&registry_json));
    let malformed = call(
        None,
        Method::GET,
        "/api/v1/shell-apps/%FF/session",
        "mso.example.com",
        &[],
    )
    .await;
    assert_eq!(malformed.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        serde_json::from_str::<Value>(&malformed.body).unwrap()["error"],
        "malformed_path"
    );
    assert_eq!(
        malformed.headers["x-mso-native-handler"],
        "shell_app_session"
    );
    let encoded = call(
        None,
        Method::GET,
        "/api/v1/shell-apps/%76ault/session",
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(encoded.status, StatusCode::OK);

    env.set("NEXT_PUBLIC_OS_DEMO", Some("1"));
    let demo = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(demo.status, StatusCode::NOT_FOUND);
    assert_eq!(
        serde_json::from_str::<Value>(&demo.body).unwrap()["error"],
        "unavailable"
    );
    assert_eq!(demo.headers["x-mso-native-handler"], "shell_app_session");
    env.set("NEXT_PUBLIC_OS_DEMO", None);

    // File-backed registry: valid, overridden, oversized, directory and final symlink.
    env.set("MSO_SURFACE_APPS_JSON", None);
    fs::write(&registry, &registry_json).unwrap();
    let from_file = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(from_file.status, StatusCode::OK);
    env.set("MSO_SURFACE_APPS_JSON", Some("[]"));
    let overridden = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(overridden.status, StatusCode::NOT_FOUND);
    env.set("MSO_SURFACE_APPS_JSON", None);
    fs::write(&registry, " ".repeat(16_385)).unwrap();
    let oversized = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(oversized.status, StatusCode::NOT_FOUND);
    fs::remove_file(&registry).unwrap();
    fs::create_dir(&registry).unwrap();
    let directory = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(directory.status, StatusCode::NOT_FOUND);
    fs::remove_dir(&registry).unwrap();
    let target = state.join("real-apps.json");
    fs::write(&target, &registry_json).unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&target, &registry).unwrap();
        let linked = call(
            None,
            Method::GET,
            PATH,
            "mso.example.com",
            &[("cookie", &owner_cookie())],
        )
        .await;
        assert_eq!(linked.status, StatusCode::BAD_GATEWAY);
        assert!(!linked.headers.contains_key("x-mso-native-handler"));
        fs::remove_file(&registry).unwrap();
    }
    env.set(
        "MSO_SURFACE_APPS_FILE",
        Some(state.join("real-apps.json").to_str().unwrap()),
    );
    let custom = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(custom.status, StatusCode::OK);
    env.set("MSO_SURFACE_APPS_FILE", None);
    fs::remove_file(&target).unwrap();
    env.set("MSO_SURFACE_APPS_JSON", Some(&registry_json));

    // Edge checks, methods and CSRF cookie handling.
    let post = call(
        None,
        Method::POST,
        PATH,
        "mso.example.com",
        &[("cookie", &owner_cookie())],
    )
    .await;
    assert_eq!(post.status, StatusCode::METHOD_NOT_ALLOWED);
    assert_eq!(post.headers[header::ALLOW], "GET, HEAD");
    assert_eq!(post.headers["x-mso-native-handler"], "shell_app_session");
    let post_plain = call(
        None,
        Method::POST,
        PATH,
        "mso.example.com",
        &[("cookie", &plain)],
    )
    .await;
    assert_eq!(post_plain.status, StatusCode::METHOD_NOT_ALLOWED);
    let put_cross = call(
        None,
        Method::PUT,
        PATH,
        "mso.example.com",
        &[("sec-fetch-site", "cross-site")],
    )
    .await;
    assert_eq!(put_cross.status, StatusCode::FORBIDDEN);
    assert_eq!(
        serde_json::from_str::<Value>(&put_cross.body).unwrap()["error"],
        "cross_origin_blocked"
    );
    let put_no_cookie = call(None, Method::PUT, PATH, "mso.example.com", &[]).await;
    assert_eq!(put_no_cookie.status, StatusCode::FORBIDDEN);
    let put_origin = call(
        None,
        Method::DELETE,
        PATH,
        "mso.example.com",
        &[("origin", "https://mso.example.com")],
    )
    .await;
    assert_eq!(put_origin.status, StatusCode::METHOD_NOT_ALLOWED);
    let absolute = call(
        None,
        Method::GET,
        &format!("http://mso.example.com{PATH}"),
        "mso.example.com",
        &[],
    )
    .await;
    assert_eq!(absolute.status, StatusCode::BAD_REQUEST);
    assert_eq!(
        absolute.headers["x-mso-native-handler"],
        "shell_app_session"
    );
    let large = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("content-length", "1048577")],
    )
    .await;
    assert_eq!(large.status, StatusCode::PAYLOAD_TOO_LARGE);
    let framed = call(
        None,
        Method::GET,
        PATH,
        "mso.example.com",
        &[("transfer-encoding", "chunked")],
    )
    .await;
    assert_eq!(framed.status, StatusCode::BAD_GATEWAY);
    let viewer_host = call(None, Method::GET, PATH, "camoufox.example.com", &[]).await;
    assert_eq!(viewer_host.status, StatusCode::NOT_FOUND);
    assert_eq!(viewer_host.body, "Not Found");
    let other_host = call(None, Method::GET, PATH, "other.test", &[]).await;
    assert_eq!(other_host.status, StatusCode::BAD_GATEWAY);

    // Sanity that helper reads did not touch stores.
    assert!(read_small(&state.join("auth-devices.json")).is_some());
    let _ = fs::remove_dir_all(&home);
}
