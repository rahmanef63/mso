//! Public A2A discovery card, ported from `app/.well-known/agent-card.json`.
mod config;
mod sessions;

use std::sync::Arc;

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::SessionSource;
use reqwest::Url;

use crate::{ordered_json, sys::BunOrigin};

fn json_reply(
    status: StatusCode,
    body: String,
    content_type: &'static str,
    cache_control: Option<&'static str>,
) -> Response {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type);
    if let Some(value) = cache_control {
        builder = builder.header(header::CACHE_CONTROL, value);
    }
    builder
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn secured(mut response: Response) -> Response {
    for (name, value) in [
        ("x-mso-native-handler", "agent_card"),
        ("x-content-type-options", "nosniff"),
        ("strict-transport-security", "max-age=31536000"),
        (
            "permissions-policy",
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)",
        ),
        ("x-robots-tag", "noindex, nofollow, noarchive"),
    ] {
        response
            .headers_mut()
            .insert(name, HeaderValue::from_static(value));
    }
    response
}

fn not_found(code: &str) -> Response {
    secured(json_reply(
        StatusCode::NOT_FOUND,
        format!("{{\"error\":\"{code}\"}}"),
        "application/json;charset=utf-8",
        Some("no-store"),
    ))
}

fn request_url(uri: &Uri, headers: &HeaderMap) -> Option<Url> {
    let target = uri
        .path_and_query()
        .map(|value| value.as_str())
        .unwrap_or("/");
    let forwarded = headers
        .get("x-forwarded-proto")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
        .map(|value| value.trim().to_ascii_lowercase());
    let proto = match forwarded.as_deref() {
        Some("http") => "http",
        Some("https") => "https",
        _ => "http",
    };
    let port = std::env::var("MSO_SERVER_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(4006);
    Url::parse(&format!("{proto}://localhost:{port}{target}")).ok()
}

pub(crate) async fn read(
    State((_sessions, _bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if crate::body_limit_exceeded(&headers) {
        return crate::body_too_large();
    }
    if method != Method::GET && method != Method::HEAD {
        let mut response = json_reply(
            StatusCode::METHOD_NOT_ALLOWED,
            "{\"error\":\"Method Not Allowed\"}".to_owned(),
            "application/json",
            None,
        );
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        return secured(response);
    }
    let Some(request) = request_url(&uri, &headers) else {
        return secured((StatusCode::BAD_REQUEST, Body::empty()).into_response());
    };
    let inbound = config::inbound_config();
    let Some(origin) = config::origin_for_request(&inbound, &request) else {
        return not_found("not_found");
    };
    let local = inbound.loopback_origin.is_some() && config::is_loopback_url(&request);
    let session = request
        .query_pairs()
        .find(|(key, _)| key == "session")
        .map(|(_, value)| value.into_owned())
        .unwrap_or_default();
    let session = session.trim_matches(crate::reads::js_space).to_owned();
    if !session.is_empty() && !local {
        return not_found("not_found");
    }
    let card = if session.is_empty() {
        config::card_json(&origin, None, local)
    } else {
        let reference = session.clone();
        let resolved =
            tokio::task::spawn_blocking(move || sessions::resolve_owner_ref(&reference)).await;
        match resolved {
            Ok(Ok(card)) => config::card_json(
                &origin,
                Some((&card.id, &card.title, &card.title_units)),
                local,
            ),
            _ => return not_found("session_not_found"),
        }
    };
    let body = ordered_json::to_string(&card);
    let cache = if local {
        "no-store"
    } else {
        "public, max-age=300"
    };
    secured(json_reply(
        StatusCode::OK,
        body,
        "application/a2a+json; charset=utf-8",
        Some(cache),
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::RuntimeInfo;
    use axum::http::Request;
    use tower::ServiceExt;

    async fn env_lock() -> tokio::sync::MutexGuard<'static, ()> {
        static LOCK: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
        LOCK.lock().await
    }

    fn app() -> axum::Router {
        let home = std::env::temp_dir().join(format!("mso-agent-card-{}", std::process::id()));
        let _ = std::fs::create_dir_all(&home);
        let sessions = Arc::new(SessionSource::new(&home, None, |_| None));
        let runtime = Arc::new(RuntimeInfo::from_lookup(|_| None));
        crate::app(runtime, None, sessions)
    }

    async fn request(
        method: &str,
        target: &str,
        headers: &[(&str, &str)],
    ) -> (StatusCode, String, Option<String>, Option<String>) {
        let mut builder = Request::builder().method(method).uri(target);
        for (key, value) in headers {
            builder = builder.header(*key, *value);
        }
        let response = app()
            .oneshot(builder.body(Body::empty()).unwrap())
            .await
            .unwrap();
        let status = response.status();
        let content_type = response
            .headers()
            .get(header::CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let cache = response
            .headers()
            .get(header::CACHE_CONTROL)
            .and_then(|v| v.to_str().ok())
            .map(str::to_owned);
        let bytes = axum::body::to_bytes(response.into_body(), 1_000_000)
            .await
            .unwrap();
        (
            status,
            String::from_utf8_lossy(&bytes).into_owned(),
            content_type,
            cache,
        )
    }

    #[tokio::test]
    async fn serves_public_and_rejects_methods_without_csrf() {
        let _guard = env_lock().await;
        std::env::set_var("NEXT_PUBLIC_OS_DEMO", "0");
        std::env::set_var("OS_A2A_INBOUND_ENABLED", "1");
        std::env::set_var("OS_PUBLIC_ORIGIN", "https://mso.hub.acme.org");
        std::env::remove_var("OS_A2A_ALLOW_LOOPBACK");
        let (status, body, content_type, cache) = request(
            "GET",
            "/.well-known/agent-card.json",
            &[("host", "mso.hub.acme.org")],
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(
            content_type.as_deref(),
            Some("application/a2a+json; charset=utf-8")
        );
        assert_eq!(cache.as_deref(), Some("public, max-age=300"));
        assert!(body.contains("\"url\":\"https://mso.hub.acme.org/a2a/v1\""));
        let (status, body, _, _) = request(
            "POST",
            "/.well-known/agent-card.json",
            &[("sec-fetch-site", "cross-site")],
        )
        .await;
        assert_eq!(status, StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(body, "{\"error\":\"Method Not Allowed\"}");
    }

    #[tokio::test]
    async fn refuses_sessions_outside_loopback_and_disabled_cards() {
        let _guard = env_lock().await;
        std::env::set_var("OS_PUBLIC_ORIGIN", "https://mso.hub.acme.org");
        std::env::remove_var("OS_A2A_ALLOW_LOOPBACK");
        let (status, body, content_type, cache) = request(
            "GET",
            "/.well-known/agent-card.json?session=private-session",
            &[],
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body, "{\"error\":\"not_found\"}");
        assert_eq!(
            content_type.as_deref(),
            Some("application/json;charset=utf-8")
        );
        assert_eq!(cache.as_deref(), Some("no-store"));
        std::env::set_var("OS_A2A_INBOUND_ENABLED", "0");
        let (status, body, _, _) = request("GET", "/.well-known/agent-card.json", &[]).await;
        assert_eq!(status, StatusCode::NOT_FOUND);
        assert_eq!(body, "{\"error\":\"not_found\"}");
        std::env::set_var("OS_A2A_INBOUND_ENABLED", "1");
    }
}
