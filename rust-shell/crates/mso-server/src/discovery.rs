//! Public OAuth discovery and protected integration metadata on the dev server.
mod authority;
mod boundaries;
mod origin;
mod preflight;
#[cfg(test)]
mod tests;
use axum::extract::State;
use axum::{
    body::Body,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::any,
    Json, Router,
};
pub(crate) use boundaries::{editor, settings_edge, settings_read};
use mso_session::SessionSource;
use mso_shell_core::ownership::{
    AUTHORIZATION_SERVER, DISCOVERY_OPTIONS, PREFLIGHT_ONLY, REGISTER, SETUP, TRANSFER,
};
pub(crate) use origin::listener;
use serde::Serialize;
use std::{env, sync::Arc};

const CORS: [(&str, &str); 4] = [
    ("access-control-allow-origin", "*"),
    ("access-control-allow-methods", "GET, OPTIONS"),
    (
        "access-control-allow-headers",
        "Content-Type, Authorization",
    ),
    ("access-control-max-age", "86400"),
];
const SCOPES: [&str; 4] = ["read", "write", "exec", "offline_access"];

#[derive(Serialize)]
struct Authorization<'a> {
    issuer: &'a str,
    authorization_endpoint: String,
    token_endpoint: String,
    registration_endpoint: String,
    response_types_supported: [&'static str; 1],
    grant_types_supported: [&'static str; 2],
    code_challenge_methods_supported: [&'static str; 1],
    token_endpoint_auth_methods_supported: [&'static str; 1],
    scopes_supported: [&'static str; 4],
    authorization_response_iss_parameter_supported: bool,
}

#[derive(Serialize)]
struct Resource<'a> {
    resource: String,
    authorization_servers: [&'a str; 1],
    scopes_supported: [&'static str; 4],
    bearer_methods_supported: [&'static str; 1],
}

fn document(path: &str, origin: &str) -> Response {
    let mut response = if path == AUTHORIZATION_SERVER {
        Json(Authorization {
            issuer: origin,
            authorization_endpoint: format!("{origin}/oauth/authorize"),
            token_endpoint: format!("{origin}/oauth/token"),
            registration_endpoint: format!("{origin}/oauth/register"),
            response_types_supported: ["code"],
            grant_types_supported: ["authorization_code", "refresh_token"],
            code_challenge_methods_supported: ["S256"],
            token_endpoint_auth_methods_supported: ["none"],
            scopes_supported: SCOPES,
            authorization_response_iss_parameter_supported: true,
        })
        .into_response()
    } else {
        Json(Resource {
            resource: format!("{origin}/mcp"),
            authorization_servers: [origin],
            scopes_supported: SCOPES,
            bearer_methods_supported: ["header"],
        })
        .into_response()
    };
    response.headers_mut().insert(
        header::CONTENT_TYPE,
        HeaderValue::from_static("application/json;charset=utf-8"),
    );
    (CORS, [(header::CACHE_CONTROL, "no-store")], response).into_response()
}

pub(crate) fn routes<S: Clone + Send + Sync + 'static>(sessions: Arc<SessionSource>) -> Router<S> {
    DISCOVERY_OPTIONS
        .iter()
        .chain(PREFLIGHT_ONLY)
        .fold(Router::new(), |app, path| {
            app.route(path, any(read))
                .route(&format!("{path}/"), any(read))
        })
        .merge(boundaries::protocols())
        .merge(
            Router::new()
                .route(TRANSFER, any(transfer))
                .route(&format!("{TRANSFER}/"), any(transfer))
                .with_state(sessions),
        )
        .layer(axum::Extension(preflight::SetupOrigins::from_env()))
}

// Only the startup public origin supplies the link. No credential store,
// export grant, transfer budget or inbound Host contributes to the URL.
#[derive(Serialize)]
struct Transfer {
    url: String,
    format: &'static str,
    version: u8,
}

async fn transfer(
    State(sessions): State<Arc<SessionSource>>,
    axum::Extension(origins): axum::Extension<preflight::SetupOrigins>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    const MARKER: &str = "integration_transfer";
    if method == Method::POST {
        return crate::routes::not_ported(uri).await.into_response();
    }
    if let Err(r) = settings_read(&method, &uri, &headers, MARKER) {
        return r;
    }
    let decision =
        tokio::task::spawn_blocking(move || crate::devices::owner(&sessions, headers)).await;
    let reply = match decision {
        Ok(Some(true)) => Json(Transfer {
            url: format!("{}/integrations?transfer=1", origins.public),
            format: "integration-bundle",
            version: 1,
        })
        .into_response(),
        Ok(Some(false)) => crate::reads::error(StatusCode::FORBIDDEN, "owner_required"),
        _ => return StatusCode::BAD_GATEWAY.into_response(),
    };
    secured(
        MARKER,
        (
            [
                ("cache-control", "no-store, private"),
                ("pragma", "no-cache"),
                ("expires", "0"),
                ("referrer-policy", "no-referrer"),
            ],
            reply,
        )
            .into_response(),
    )
}

pub(super) fn cockpit_host(host: &str) -> bool {
    matches!(
        authority::classify(Some(host)),
        authority::Authority::Cockpit
    )
}

fn enabled() -> bool {
    env::var("OS_MCP_ENABLED").as_deref() == Ok("1")
        && env::var("NEXT_PUBLIC_OS_DEMO").as_deref() != Ok("1")
}

async fn read(
    axum::Extension(origins): axum::Extension<preflight::SetupOrigins>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let path = uri.path().trim_end_matches('/');
    let handler = if PREFLIGHT_ONLY.contains(&path) {
        // Axum's method fallback adds Allow to the existing 404. Return
        // not_ported directly so unrelated methods keep their exact headers.
        if method != Method::OPTIONS {
            return crate::routes::not_ported(uri).await.into_response();
        }
        "preflight"
    } else {
        "oauth_discovery"
    };
    let host = headers.get(header::HOST).and_then(|v| v.to_str().ok());
    let response = if method == Method::TRACE {
        (
            StatusCode::METHOD_NOT_ALLOWED,
            [
                (header::CACHE_CONTROL, "no-store"),
                (header::CONNECTION, "close"),
            ],
        )
            .into_response()
    } else {
        match authority::classify(host) {
            authority::Authority::Reserved => (StatusCode::NOT_FOUND, "Not Found").into_response(),
            authority::Authority::Viewer => viewer_denial(),
            authority::Authority::Cockpit => match path {
                SETUP => origins.response(&headers),
                REGISTER if enabled() => preflight::register(),
                REGISTER => hidden(),
                _ => cockpit(method, uri, headers),
            },
        }
    };
    secured(handler, response)
}

pub(super) fn secured(handler: &'static str, response: Response) -> Response {
    // scripts/server-headers.mjs applies these even to rejections.
    (
        [
            ("x-content-type-options", "nosniff"),
            ("strict-transport-security", "max-age=31536000"),
            ("x-robots-tag", "noindex, nofollow, noarchive"),
            ("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)"),
            ("x-mso-native-handler", handler),
        ],
        response,
    ).into_response()
}

fn cockpit(method: Method, uri: Uri, headers: HeaderMap) -> Response {
    if !matches!(method, Method::GET | Method::HEAD | Method::OPTIONS) {
        // Machine protocol endpoints do not run the browser mutation gate.
        (
            StatusCode::METHOD_NOT_ALLOWED,
            [(header::ALLOW, "GET, HEAD, OPTIONS")],
            Json(serde_json::json!({"error":"Method Not Allowed"})),
        )
            .into_response()
    } else if !enabled() {
        hidden()
    } else if method == Method::OPTIONS {
        (StatusCode::NO_CONTENT, CORS).into_response()
    } else {
        document(uri.path().trim_end_matches('/'), &origin::public(&headers))
    }
}

pub(super) fn hidden() -> Response {
    (StatusCode::NOT_FOUND, Body::from("Not Found")).into_response()
}

fn viewer_denial() -> Response {
    (
        StatusCode::NOT_FOUND,
        [
            ("cache-control", "no-store, no-transform"),
            ("cdn-cache-control", "no-store"),
            ("cloudflare-cdn-cache-control", "no-store"),
        ],
        "Not Found",
    )
        .into_response()
}
