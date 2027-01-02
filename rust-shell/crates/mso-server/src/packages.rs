//! Paired development listener only. The standalone router stays unchanged.
mod parse;
mod probe;

use crate::{
    admission::{Authority, Decision},
    reads::{error, js_space},
};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::any,
    Json, Router,
};
use mso_shell_core::ownership::PACKAGES;
use std::{io, net::SocketAddr, sync::Arc};

pub async fn serve(address: SocketAddr) -> io::Result<()> {
    if !address.ip().is_loopback() {
        return Err(io::ErrorKind::PermissionDenied.into());
    }
    let parent = nix::unistd::getppid();
    let authority = Authority::from_parent()?;
    let app = Router::new()
        .route(PACKAGES, any(read))
        .route(&format!("{PACKAGES}/"), any(read))
        .fallback(crate::routes::not_ported)
        .with_state(authority);
    let listener = tokio::net::TcpListener::bind(address).await?;
    // Do not leave an orphan listener when the paired launcher disappears.
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            while nix::unistd::getppid() == parent {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            }
        })
        .await
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct Report<'a> {
    manager: Option<&'static str>,
    available: bool,
    updates: Vec<parse::Update<'a>>,
    truncated: bool,
    checked_at: String,
    source: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    diagnostic: Option<Box<serde_json::value::RawValue>>,
}

// JS slice(0, 320) can leave a single high surrogate. JSON.stringify
// escapes it. Preserve that wire value instead of emitting a replacement glyph.
fn diagnostic(s: &str) -> Option<Box<serde_json::value::RawValue>> {
    let mut units: Vec<_> = s.trim_matches(js_space).encode_utf16().take(320).collect();
    let split = if units.last().is_some_and(|c| (0xd800..=0xdbff).contains(c)) {
        units.pop()
    } else {
        None
    };
    let mut json = serde_json::to_string(&String::from_utf16(&units).ok()?).ok()?;
    if let Some(high) = split {
        json.pop();
        json.push_str(&format!("\\u{high:04x}\""));
    }
    serde_json::value::RawValue::from_string(json).ok()
}

async fn report(checked_at: String) -> Response {
    let (manager, raw) = probe::inspect().await;
    let mut updates = match &raw {
        Ok(text) => parse::parse(manager.unwrap_or_default(), text),
        Err(_) => Vec::new(),
    };
    let truncated = updates.len() > 250;
    updates.truncate(250);
    let diagnostic = raw.as_ref().err().and_then(|s| diagnostic(s));
    let payload = Report {
        manager,
        available: raw.is_ok(),
        updates,
        truncated,
        checked_at,
        source: "local-cache",
        diagnostic,
    };
    ([(header::CACHE_CONTROL, "no-store")], Json(payload)).into_response()
}

pub(super) async fn read(
    State(authority): State<Arc<Authority>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut reply = if matches!(method, Method::GET | Method::HEAD) {
        match authority.decide(uri.path(), &method, &headers).await {
            Some(Decision::Granted(time)) => report(time).await,
            Some(Decision::Unauthorized) => error(StatusCode::UNAUTHORIZED, "unauthorized"),
            Some(Decision::Limited) => error(
                StatusCode::TOO_MANY_REQUESTS,
                "too many package update checks",
            ),
            None => return StatusCode::BAD_GATEWAY.into_response(),
        }
    } else {
        crate::read_only_rejection(method, headers)
    };
    reply
        .headers_mut()
        .insert("x-mso-native-handler", HeaderValue::from_static("packages"));
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}
