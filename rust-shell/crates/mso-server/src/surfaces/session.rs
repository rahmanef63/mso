//! `GET /api/v1/shell-apps/[id]/session`: an owner-only, app-bound ticket for a
//! reviewed loopback shell app, or the redirect that carries it in a URL fragment.
use super::{credential, registry::Registry};
use crate::{
    auth_me::answer,
    discovery::{self, settings_read},
    reads::error,
    sys::BunOrigin,
};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{owner_payload, OwnerCheck, SessionSource};
use mso_shell_core::ownership::shell_app_session_id;
use reqwest::Url;
use serde::Serialize;
use std::{
    collections::HashMap,
    env,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

const MARKER: &str = "shell_app_session";

enum Outcome {
    Reply(Response),
    Fallback,
}

struct SessionApp {
    id: String,
    origin: String,
    start: String,
}

fn decode(raw: &str) -> Option<String> {
    let mut bytes = raw.bytes();
    let mut out = Vec::with_capacity(raw.len());
    while let Some(byte) = bytes.next() {
        out.push(if byte == b'%' {
            let high = char::from(bytes.next()?).to_digit(16)?;
            let low = char::from(bytes.next()?).to_digit(16)?;
            (high * 16 + low) as u8
        } else {
            byte
        });
    }
    String::from_utf8(out).ok()
}

fn hostname(url: &Url) -> Option<String> {
    let host = url.host_str()?;
    let raw = host.strip_suffix('.').unwrap_or(host);
    Some(raw.to_ascii_lowercase())
}

fn host_key(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host,
    }
}

fn session_apps(
    registry: &Registry,
    cockpit_raw: Option<&str>,
    port: Option<&str>,
) -> Vec<SessionApp> {
    let Some(cockpit_raw) = cockpit_raw.filter(|value| !value.is_empty()) else {
        return Vec::new();
    };
    let Ok(cockpit) = Url::parse(cockpit_raw) else {
        return Vec::new();
    };
    if cockpit.scheme() != "https" {
        return Vec::new();
    }
    let cockpit_origin = cockpit.origin().ascii_serialization();
    let cockpit_host = hostname(&cockpit);
    let port = port.unwrap_or("4005");
    let mut candidates = Vec::new();
    for app in registry.apps() {
        let Some(upstream_port) = app.session_port.as_ref() else {
            continue;
        };
        let origin = app.origin.origin().ascii_serialization();
        if origin == cockpit_origin || hostname(&app.origin) == cockpit_host {
            continue;
        }
        if upstream_port == port {
            continue;
        }
        candidates.push((
            host_key(&app.origin),
            SessionApp {
                id: app.id,
                origin,
                start: app.start,
            },
        ));
    }
    let mut hosts: HashMap<String, usize> = HashMap::new();
    for (host, _) in &candidates {
        *hosts.entry(host.clone()).or_default() += 1;
    }
    candidates
        .into_iter()
        .filter(|(host, _)| hosts.get(host) == Some(&1))
        .map(|(_, app)| app)
        .collect()
}

fn shell_headers(mut response: Response) -> Response {
    let headers = response.headers_mut();
    headers.insert(
        header::CACHE_CONTROL,
        HeaderValue::from_static("no-store, no-transform"),
    );
    headers.insert("cdn-cache-control", HeaderValue::from_static("no-store"));
    headers.insert(
        "cloudflare-cdn-cache-control",
        HeaderValue::from_static("no-store"),
    );
    headers.insert(
        header::REFERRER_POLICY,
        HeaderValue::from_static("no-referrer"),
    );
    response
}

fn baseline(mut response: Response) -> Response {
    let headers = response.headers_mut();
    for (name, value) in [
        ("x-content-type-options", "nosniff"),
        ("strict-transport-security", "max-age=31536000"),
        ("x-robots-tag", "noindex, nofollow, noarchive"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)",
        ),
    ] {
        if !headers.contains_key(name) {
            headers.insert(name, HeaderValue::from_static(value));
        }
    }
    response
}

fn json_response(status: StatusCode, body: String) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

#[derive(Serialize)]
struct Ticket<'a> {
    origin: &'a str,
    ticket: &'a str,
}

fn native(
    sessions: &SessionSource,
    id: &str,
    redirect: bool,
    host: Option<&str>,
    cookie: Option<&str>,
) -> Outcome {
    let demo = env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1");
    let app = if demo {
        None
    } else {
        match Registry::configured() {
            Ok(registry) => {
                let cockpit = env::var("OS_PUBLIC_ORIGIN").ok();
                let port = env::var("PORT").ok();
                session_apps(&registry, cockpit.as_deref(), port.as_deref())
                    .into_iter()
                    .find(|app| app.id == id)
            }
            Err(()) => return Outcome::Fallback,
        }
    };
    let Some(app) = app else {
        return Outcome::Reply(shell_headers(json_response(
            StatusCode::NOT_FOUND,
            r#"{"error":"unavailable"}"#.into(),
        )));
    };
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return Outcome::Fallback;
    };
    let now = now.as_millis() as f64;
    let owner = match owner_payload(sessions, host, cookie, now) {
        OwnerCheck::Owner(owner) => owner,
        OwnerCheck::Denied => {
            return Outcome::Reply(shell_headers(json_response(
                StatusCode::UNAUTHORIZED,
                r#"{"error":"unauthorized"}"#.into(),
            )))
        }
        OwnerCheck::AskBun(_) => return Outcome::Fallback,
    };
    let Some(ticket) = credential::ticket(
        &app.id,
        &app.origin,
        owner.payload_json(),
        owner.secret(),
        now,
    ) else {
        return Outcome::Fallback;
    };
    let response = if redirect {
        let destination = format!("{}{}#app_ticket={ticket}", app.origin, app.start);
        Response::builder()
            .status(StatusCode::FOUND)
            .header(header::LOCATION, destination)
            .body(Body::empty())
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
    } else {
        match serde_json::to_string(&Ticket {
            origin: &app.origin,
            ticket: &ticket,
        }) {
            Ok(body) => json_response(StatusCode::OK, body),
            Err(_) => return Outcome::Fallback,
        }
    };
    Outcome::Reply(shell_headers(response))
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Err(mut reply) = settings_read(&method, &uri, &headers, MARKER) {
        if reply.status() == StatusCode::METHOD_NOT_ALLOWED {
            reply
                .headers_mut()
                .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        }
        return reply;
    }
    let Some(raw_id) = shell_app_session_id(uri.path()) else {
        return discovery::secured(MARKER, error(StatusCode::BAD_REQUEST, "malformed_path"));
    };
    let Some(id) = decode(raw_id) else {
        return discovery::secured(MARKER, error(StatusCode::BAD_REQUEST, "malformed_path"));
    };
    let redirect = form_urlencoded::parse(uri.query().unwrap_or_default().as_bytes())
        .find(|(key, _)| key == "redirect")
        .is_some_and(|(_, value)| value == "1");
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let cookie = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let result = tokio::task::spawn_blocking(move || {
        native(&sessions, &id, redirect, host.as_deref(), cookie.as_deref())
    })
    .await;
    let reply = match result {
        Ok(Outcome::Reply(reply)) => reply,
        Ok(Outcome::Fallback) | Err(_) => {
            let fallback = answer(bun, Method::GET, uri.to_string(), headers, |_, _| None).await;
            return if fallback.status() == StatusCode::BAD_GATEWAY {
                fallback
            } else {
                let mut fallback = baseline(shell_headers(fallback));
                if fallback.status().is_redirection() {
                    if let Some(value) = fallback.headers().get(header::CONTENT_TYPE) {
                        if value == "application/octet-stream" {
                            fallback.headers_mut().remove(header::CONTENT_TYPE);
                        }
                    }
                }
                fallback
            };
        }
    };
    discovery::secured(MARKER, reply)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn app(id: &str, origin: &str, upstream: Option<&str>) -> serde_json::Value {
        let mut row = json!({
            "id": id, "title": id, "origin": origin, "startPath": "/",
            "renderer": "iframe", "presentation": "inline", "environment": "production",
            "placements": ["shell"],
        });
        if let Some(upstream) = upstream {
            row["sessionUpstream"] = json!(upstream);
        }
        row
    }

    #[test]
    fn session_apps_require_reviewed_unique_https_hosts_and_a_distinct_upstream_port() {
        let rows = [
            app("good", "https://good.test", Some("http://127.0.0.1:9131")),
            app("none", "https://none.test", None),
            app(
                "same-port",
                "https://loop.test",
                Some("http://127.0.0.1:4005"),
            ),
            app(
                "custom-port",
                "https://custom.test",
                Some("http://localhost:8123"),
            ),
            app(
                "cockpit",
                "https://mso.example.com",
                Some("http://127.0.0.1:9131"),
            ),
            app(
                "same-host",
                "https://mso.example.com:9443",
                Some("http://127.0.0.1:9131"),
            ),
            app("dup-a", "https://dup.test", Some("http://127.0.0.1:9131")),
            app("dup-b", "https://dup.test", Some("http://127.0.0.1:9132")),
            app(
                "dot",
                "https://mso.example.com.",
                Some("http://127.0.0.1:9131"),
            ),
            app("http", "http://plain.test", Some("http://127.0.0.1:9131")),
        ];
        let registry = Registry::parse(&json!(rows).to_string(), true);
        let kept = session_apps(&registry, Some("https://mso.example.com"), Some("4005"));
        let ids: Vec<_> = kept.iter().map(|app| app.id.as_str()).collect();
        assert_eq!(ids, ["good", "custom-port"]);
        assert_eq!(
            kept.iter()
                .map(|app| app.start.as_str())
                .collect::<Vec<_>>(),
            ["/", "/"]
        );
        assert_eq!(
            kept.iter()
                .map(|app| app.origin.as_str())
                .collect::<Vec<_>>(),
            ["https://good.test", "https://custom.test"]
        );
        let custom = session_apps(&registry, Some("https://mso.example.com"), Some("8123"));
        assert_eq!(
            custom.iter().map(|app| app.id.as_str()).collect::<Vec<_>>(),
            ["good", "same-port"]
        );
    }

    #[test]
    fn session_apps_fail_closed_without_an_https_cockpit_or_port() {
        let registry = Registry::parse(
            &json!([app(
                "good",
                "https://good.test",
                Some("http://127.0.0.1:9131")
            )])
            .to_string(),
            true,
        );
        for cockpit in [
            None,
            Some(""),
            Some("http://mso.example.com"),
            Some("not a url"),
        ] {
            assert!(session_apps(&registry, cockpit, Some("4005")).is_empty());
        }
        assert!(session_apps(&registry, Some("https://mso.example.com"), Some("9131")).is_empty());
        assert_eq!(
            session_apps(&registry, Some("https://mso.example.com"), Some("")).len(),
            1
        );
    }

    #[test]
    fn path_segment_decoding_is_strict_and_host_keys_normalize_like_url() {
        assert_eq!(decode("vault%2Dapp").as_deref(), Some("vault-app"));
        assert_eq!(decode("vault+app").as_deref(), Some("vault+app"));
        assert!(decode("bad%").is_none());
        assert!(decode("bad%zz").is_none());
        assert!(decode("%FF").is_none());
        let url = Url::parse("https://example.test:8443/").unwrap();
        assert_eq!(host_key(&url), "example.test:8443");
        let default = Url::parse("https://example.test:443/").unwrap();
        assert_eq!(host_key(&default), "example.test");
        assert_eq!(
            hostname(&Url::parse("https://EXAMPLE.test./").unwrap()).as_deref(),
            Some("example.test")
        );
    }
}
