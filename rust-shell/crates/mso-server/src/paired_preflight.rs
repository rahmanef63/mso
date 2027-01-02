//! Isolated Linux development pair. Only Bun evaluates browser origin and
//! records handler exceptions. No access to sessions, tools or package quota.
use crate::{admission::Authority, discovery};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::any,
    Json, Router,
};
use mso_shell_core::ownership::MCP_PREFLIGHT;
use serde::{Deserialize, Serialize};
use std::{io, net::SocketAddr, sync::Arc};

pub async fn serve(address: SocketAddr) -> io::Result<()> {
    let app = Router::new()
        .route(MCP_PREFLIGHT, any(read))
        .route(&format!("{MCP_PREFLIGHT}/"), any(read));
    Authority::serve(address, app).await
}

#[derive(Serialize)]
struct Probe<'a> {
    id: u64,
    method: &'static str,
    path: &'a str,
    host: &'a str,
    origin: &'a str,
    proto: &'a str,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Allowed,
    Forbidden,
    Disabled,
    Error,
    Refused,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Policy {
    id: u64,
    kind: Kind,
    origin: Option<String>,
    csp: Option<String>,
    deny_frame: Option<bool>,
}

const METHODS: &str = "POST, GET, OPTIONS";

fn allowed(origin: Option<String>) -> Option<Response> {
    let mut res = (StatusCode::NO_CONTENT, [(header::ALLOW, METHODS)]).into_response();
    if let Some(value) = origin {
        if value.is_empty() || value == "*" {
            return None;
        }
        res.headers_mut()
            .insert(header::ACCESS_CONTROL_ALLOW_ORIGIN, value.parse().ok()?);
        for (name, value) in [
            (header::ACCESS_CONTROL_ALLOW_METHODS, METHODS),
            (header::ACCESS_CONTROL_ALLOW_HEADERS, "Content-Type, Authorization, Mso-Session-Id, Mcp-Session-Id, MCP-Protocol-Version, Mcp-Method, Mcp-Name"),
            (header::ACCESS_CONTROL_EXPOSE_HEADERS, "Mcp-Session-Id, WWW-Authenticate"),
            (header::ACCESS_CONTROL_MAX_AGE, "86400"),
            (header::VARY, "Origin"),
        ] {
            res.headers_mut().insert(name, HeaderValue::from_static(value));
        }
    }
    Some(res)
}

fn render(id: u64, bytes: &[u8], slash: bool, browser: bool) -> Option<Response> {
    let p: Policy = serde_json::from_slice(bytes).ok()?;
    if p.id != id || p.origin.is_some() != (browser && matches!(p.kind, Kind::Allowed)) {
        return None;
    }
    let document = slash && !matches!(p.kind, Kind::Error | Kind::Refused);
    if p.csp.is_some() != document || p.deny_frame.is_some() != document {
        return None;
    }
    let mut res = match p.kind {
        Kind::Allowed => allowed(p.origin)?,
        Kind::Disabled => discovery::hidden(),
        Kind::Forbidden => (
            StatusCode::FORBIDDEN,
            [
                (header::CACHE_CONTROL, "no-store"),
                (header::CONTENT_TYPE, "application/json;charset=utf-8"),
            ],
            r#"{"error":"forbidden_origin"}"#,
        )
            .into_response(),
        Kind::Error => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error":"Internal Server Error"})),
        )
            .into_response(),
        Kind::Refused => return Some(StatusCode::BAD_GATEWAY.into_response()),
    };
    if let Some(csp) = p.csp {
        if csp.is_empty() {
            return None;
        }
        res.headers_mut()
            .insert(header::CONTENT_SECURITY_POLICY, csp.parse().ok()?);
        if p.deny_frame? {
            res.headers_mut()
                .insert(header::X_FRAME_OPTIONS, HeaderValue::from_static("DENY"));
        }
    }
    Some(discovery::secured("mcp_preflight", res))
}

fn single<'a>(headers: &'a HeaderMap, key: &str, limit: usize) -> Option<&'a str> {
    let mut values = headers.get_all(key).iter();
    let Some(value) = values.next() else {
        return Some("");
    };
    let value = value.to_str().ok()?;
    (values.next().is_none() && value.len() <= limit).then_some(value)
}

pub(super) async fn read(
    State(authority): State<Arc<Authority>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method != Method::OPTIONS {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let (Some(host), Some(origin), Some(proto)) = (
        single(&headers, "host", 255),
        single(&headers, "origin", 8192),
        single(&headers, "x-forwarded-proto", 1024),
    ) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if host.is_empty() {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    if headers
        .get(header::CONTENT_LENGTH)
        .and_then(|h| h.to_str().ok()?.parse::<u64>().ok())
        .is_some_and(|n| n > 1024 * 1024)
    {
        return discovery::secured(
            "mcp_preflight",
            (
                StatusCode::PAYLOAD_TOO_LARGE,
                [(header::CACHE_CONTROL, "no-store")],
            )
                .into_response(),
        );
    }
    let path = uri.path();
    authority
        .submit(
            16384,
            |id| Probe {
                id,
                method: "OPTIONS",
                path,
                host,
                origin,
                proto,
            },
            |id, bytes| render(id, bytes, path.ends_with('/'), !origin.is_empty()),
        )
        .await
        .unwrap_or_else(|| StatusCode::BAD_GATEWAY.into_response())
}
