//! Three explicit, non-dispatching methods. No upstream request, bearer
//! authentication, editor execution or MCP session mutation is performed.
use super::{authority, enabled, hidden, secured};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::any,
    Router,
};
use base64::{engine::general_purpose::STANDARD, Engine};
use mso_session::SessionSource;
use mso_shell_core::ownership::{A2A, MCP};
use ring::rand::{SecureRandom, SystemRandom};
use std::{env, sync::Arc};

pub(super) fn protocols<S: Clone + Send + Sync + 'static>() -> Router<S> {
    [A2A, MCP].into_iter().fold(Router::new(), |router, path| {
        router
            .route(path, any(protocol))
            .route(&format!("{path}/"), any(protocol))
    })
}

// Separate the HTTP edge from the handler. A framed request with an
// indeterminate size is outside this development listener's proof.
pub(crate) fn edge<'a>(headers: &'a HeaderMap, marker: &'static str) -> Result<&'a str, Response> {
    if headers.contains_key(header::TRANSFER_ENCODING) {
        return Err(StatusCode::BAD_GATEWAY.into_response());
    }
    if headers
        .get(header::CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok()?.parse::<u64>().ok())
        .is_some_and(|n| n > 1_048_576)
    {
        return Err(secured(
            marker,
            (
                StatusCode::PAYLOAD_TOO_LARGE,
                [
                    (header::CACHE_CONTROL, "no-store"),
                    (header::CONNECTION, "close"),
                ],
            )
                .into_response(),
        ));
    }
    let host = headers
        .get(header::HOST)
        .and_then(|v| v.to_str().ok())
        .ok_or_else(|| StatusCode::BAD_GATEWAY.into_response())?;
    if headers.get_all(header::HOST).iter().count() != 1
        || host.parse::<axum::http::uri::Authority>().is_err()
        || host.contains('@')
        || headers.contains_key(header::UPGRADE)
    {
        return Err(StatusCode::BAD_GATEWAY.into_response());
    }
    match authority::classify(Some(host)) {
        authority::Authority::Cockpit => Ok(host),
        authority::Authority::Viewer => Err(secured(marker, super::viewer_denial())),
        authority::Authority::Reserved => Err(StatusCode::BAD_GATEWAY.into_response()),
    }
}

// Absolute targets, TRACE and host framing are refused before any route logic.
pub(crate) fn settings_edge(
    method: &Method,
    uri: &Uri,
    headers: &HeaderMap,
    marker: &'static str,
) -> Result<(), Response> {
    // scripts/server.mjs rejects absolute targets and TRACE before auth.
    if uri.scheme().is_some() || method == Method::TRACE {
        let status = if uri.scheme().is_some() {
            StatusCode::BAD_REQUEST
        } else {
            StatusCode::METHOD_NOT_ALLOWED
        };
        return Err(secured(
            marker,
            (
                status,
                [
                    (header::CACHE_CONTROL, "no-store"),
                    (header::CONNECTION, "close"),
                ],
            )
                .into_response(),
        ));
    }
    edge(headers, marker)?;
    Ok(())
}

// Owner settings with a separate Bun POST. Call after excluding POST and
// before opening any state, including the device registry.
pub(crate) fn settings_read(
    method: &Method,
    uri: &Uri,
    headers: &HeaderMap,
    marker: &'static str,
) -> Result<(), Response> {
    settings_edge(method, uri, headers, marker)?;
    if !matches!(*method, Method::GET | Method::HEAD) {
        return Err(secured(
            marker,
            crate::devices::rejected(method.clone(), headers.clone()),
        ));
    }
    Ok(())
}

pub(crate) async fn editor(
    State((sessions, _)): State<(Arc<SessionSource>, crate::sys::BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method == Method::POST {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let marker = "editor_tools";
    if let Err(r) = edge(&headers, marker) {
        return r;
    }
    let response = if matches!(method, Method::GET | Method::HEAD) {
        match tokio::task::spawn_blocking(move || crate::devices::owner(&sessions, headers)).await {
            Ok(Some(true)) => (
                [(header::CONTENT_TYPE, "application/json")],
                Body::from(include_str!("../editor-tools.json")),
            )
                .into_response(),
            Ok(Some(false)) => crate::reads::error(StatusCode::UNAUTHORIZED, "unauthorized"),
            _ => return StatusCode::BAD_GATEWAY.into_response(),
        }
    } else {
        crate::devices::rejected(method, headers)
    };
    secured(marker, response)
}

async fn protocol(method: Method, uri: Uri, headers: HeaderMap) -> Response {
    let path = uri.path().trim_end_matches('/');
    let marker = match (path, &method) {
        (A2A, &Method::GET | &Method::HEAD) => "a2a_get",
        (MCP, &Method::DELETE) => "mcp_delete",
        _ => return crate::routes::not_ported(uri).await.into_response(),
    };
    let host = match edge(&headers, marker) {
        Ok(host) => host,
        Err(r) => return r,
    };
    // app/mcp/handler.ts handleDeleteMcp takes no request and reads only
    // the enable/demo switch. The separate paired OPTIONS listener is untouched.
    let mut response = if path == A2A {
        (
            StatusCode::METHOD_NOT_ALLOWED,
            [
                (header::ALLOW, "POST"),
                (header::CONTENT_TYPE, "application/json"),
            ],
            Body::from(r#"{"error":"method_not_allowed"}"#),
        )
            .into_response()
    } else if enabled() {
        (
            StatusCode::METHOD_NOT_ALLOWED,
            [
                (header::ALLOW, "POST, GET"),
                (header::CACHE_CONTROL, "no-store"),
            ],
        )
            .into_response()
    } else {
        hidden()
    };
    if uri.path().ends_with('/') && document(&mut response, &headers, host, path == A2A).is_none() {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    secured(marker, response)
}

// proxy.ts uses btoa(crypto.randomUUID()) only on the slash spellings.
fn nonce() -> Option<String> {
    let mut bytes = [0; 16];
    SystemRandom::new().fill(&mut bytes).ok()?;
    bytes[6] = (bytes[6] & 15) | 64;
    bytes[8] = (bytes[8] & 63) | 128;
    let hex = format!("{:032x}", u128::from_be_bytes(bytes));
    Some(STANDARD.encode(format!(
        "{}-{}-{}-{}-{}",
        &hex[..8],
        &hex[8..12],
        &hex[12..16],
        &hex[16..20],
        &hex[20..]
    )))
}

fn document(response: &mut Response, request: &HeaderMap, host: &str, read: bool) -> Option<()> {
    let dev = env::var("MSO_DEV").as_deref() == Ok("1")
        || env::var("NODE_ENV").as_deref() == Ok("development");
    let authority = host.parse::<axum::http::uri::Authority>().ok()?;
    let frameable = dev
        && matches!(
            authority.host().to_ascii_lowercase().as_str(),
            "localhost" | "127.0.0.1" | "[::1]"
        );
    let scripts = if dev { " 'unsafe-eval'" } else { "" };
    let ancestors = if frameable { "*" } else { "'none'" };
    let csp = format!(concat!(
        "default-src 'self'; script-src 'self' 'nonce-{}' 'strict-dynamic' 'wasm-unsafe-eval'{}; ",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; ",
        "img-src 'self' data: blob: https:; connect-src 'self' https://staticimgly.com blob: data:; ",
        "worker-src 'self' blob:; child-src 'self' blob:; media-src 'self' blob: data:; ",
        "frame-src 'self' https: blob: data:; manifest-src 'self'; object-src 'none'; base-uri 'self'; ",
        "form-action 'self'; frame-ancestors {}"
    ), nonce()?, scripts, ancestors);
    let h = response.headers_mut();
    h.insert(header::CONTENT_SECURITY_POLICY, csp.parse().ok()?);
    if !frameable {
        h.insert(header::X_FRAME_OPTIONS, "DENY".parse().ok()?);
    }
    if read
        && (request.get_all(header::ACCEPT).iter().any(|v| {
            v.to_str()
                .is_ok_and(|s| s.to_ascii_lowercase().contains("text/html"))
        }) || request.get("rsc").is_some_and(|v| v == "1")
            || request.contains_key("next-router-prefetch")
            || request.contains_key("next-router-state-tree"))
    {
        h.insert(
            header::CACHE_CONTROL,
            "private, no-store, max-age=0, must-revalidate"
                .parse()
                .ok()?,
        );
        h.insert(header::VARY, "Cookie".parse().ok()?);
        h.insert(header::EXPIRES, "0".parse().ok()?);
        h.insert(header::PRAGMA, "no-cache".parse().ok()?);
    }
    Some(())
}
