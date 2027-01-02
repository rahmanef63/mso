//! Viewer GET routes on the standalone server. Keep ambiguous sessions with Bun.
use crate::{features::asset, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Json,
};
use mso_session::{Check, SessionSource};
use serde_json::json;
use std::{sync::Arc, time::SystemTime};

pub(super) fn error(status: StatusCode, code: &str) -> Response {
    (status, Json(json!({"error": code}))).into_response()
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut reply = if matches!(method, Method::GET | Method::HEAD) {
        match native(sessions, &uri, &headers).await {
            Some(r) => r,
            None => return fallback(bun, &uri, headers).await,
        }
    } else {
        crate::read_only_rejection(method, headers)
    };
    reply.headers_mut().insert(
        "x-mso-native-handler",
        HeaderValue::from_static("feature_asset"),
    );
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}

async fn native(sessions: Arc<SessionSource>, uri: &Uri, headers: &HeaderMap) -> Option<Response> {
    let Some(parts) = asset::parts(uri.path()) else {
        return Some(error(StatusCode::BAD_REQUEST, "malformed_path"));
    };
    let headers = headers.clone();
    tokio::task::spawn_blocking(move || {
        let text = |key| headers.get(key).and_then(|v| v.to_str().ok());
        let mut reply = if std::env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
            error(StatusCode::NOT_FOUND, "feature_not_found")
        } else {
            let now = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .ok()?;
            match mso_session::check(
                &sessions,
                text(header::HOST),
                text(header::COOKIE),
                now.as_millis() as f64,
            ) {
                Check::SignedOut => error(StatusCode::UNAUTHORIZED, "unauthorized"),
                Check::AskBun(_) => return None,
                Check::SignedIn(user) => asset::serve(parts, user.role)?,
            }
        };
        reply.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, private"),
        );
        Some(reply)
    })
    .await
    .ok()?
}

// Only a fixed read path on the configured loopback listener. Preserve the
// upstream version and sandbox policy, which the generic JSON proxy drops.
async fn fallback(bun: BunOrigin, uri: &Uri, headers: HeaderMap) -> Response {
    relay(bun, uri, headers)
        .await
        .unwrap_or_else(|| StatusCode::BAD_GATEWAY.into_response())
}

async fn relay(bun: BunOrigin, uri: &Uri, headers: HeaderMap) -> Option<Response> {
    let origin = bun.filter(|v| v.is_loopback())?;
    let path = uri.path_and_query()?.as_str();
    let url = reqwest::Url::parse(&format!("{}{path}", origin.as_origin_string())).ok()?;
    if url.path() != uri.path()
        || mso_shell_core::ownership::feature_asset_parts(url.path()).is_none()
    {
        return None;
    }
    let client = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .ok()?;
    let mut req = client.get(url);
    for key in [header::HOST, header::COOKIE] {
        for value in headers.get_all(&key) {
            req = req.header(&key, value);
        }
    }
    let mut upstream = req.send().await.ok()?;
    let mut builder = Response::builder().status(upstream.status());
    let h = upstream.headers();
    if upstream.status().is_success()
        && (!h.contains_key(header::CONTENT_SECURITY_POLICY)
            || !h.contains_key("x-mso-feature-version"))
    {
        return None;
    }
    for key in [
        "content-type",
        "cache-control",
        "x-frame-options",
        "x-content-type-options",
        "content-security-policy",
        "referrer-policy",
        "x-mso-feature-version",
        "allow",
    ] {
        if let Some(value) = h.get(key) {
            builder = builder.header(key, value);
        }
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = upstream.chunk().await.ok()? {
        if bytes.len() + chunk.len() > 5 * 1024 * 1024 {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    builder.body(axum::body::Body::from(bytes)).ok()
}

// ECMAScript WhiteSpace + LineTerminator for trim and regular expressions.
pub(super) fn js_space(c: char) -> bool {
    c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace())
}
