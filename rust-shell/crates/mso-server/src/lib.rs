//! Rust port of the MSO API server.
//!
//! The Bun process (`scripts/server.mjs` + `app/**/route.ts`) is being replaced route
//! group by route group. Each group is recorded against Bun with rust-anything, ported
//! here, and only switched over once its gate passes. See `docs/RUST-PORT.md`.
//!
//! Native today: the public MCP client document, the service worker, `GET /api/health`, the host metrics group in [`sys`], and
//! [`auth_me`] with the file reads. [`routes`] has
//! the ownership table, [`config`] resolves the state directory and [`fixture`] writes a
//! synthetic `~/.mso`.

mod account;
#[cfg(target_os = "linux")]
mod admission;
mod agent_card;
mod agent_profiles;
mod apps;
pub mod artcraft;
pub mod auth_me;
mod automation;
mod camoufox;
pub mod catalog;
mod channels;
mod composio_session;
pub mod config;
mod devices;
mod discovery;
mod features;
pub mod fixture;
pub mod health;
mod history;
#[cfg(target_os = "linux")]
mod host_probe;
mod integrations;
mod jsjson;
mod mcp_client;
mod memory;
mod ordered_json;
#[cfg(target_os = "linux")]
pub mod packages;
#[cfg(target_os = "linux")]
pub mod paired_preflight;
mod prefs;
mod reads;
pub mod routes;
mod security_store;
mod status;
mod stock;
mod surfaces;
pub mod sys;

use std::sync::Arc;

use axum::{
    routing::{any, get},
    Router,
};
use mso_session::SessionSource;
use mso_shell_core::{
    fs_files,
    ownership::{
        ACCOUNT, AGENT_CARD, AGENT_PROFILES, ARTCRAFT, ARTCRAFT_ARTIFACT, ARTCRAFT_JOBS, AUTH_ME,
        AUTOMATION, CAMOUFOX_SESSION, CHANNELS, COMPOSIO_SESSION, DEVICES, EDITOR, FEATURES,
        MCP_CLIENT_METADATA, MEMORY, PREFS, SHELL_APPS, STOCK, WORKFLOW_EMBEDS,
    },
    service_worker, sys_api,
};

fn read_only_rejection(
    method: axum::http::Method,
    headers: axum::http::HeaderMap,
) -> axum::response::Response {
    use axum::{
        http::{header, StatusCode},
        response::IntoResponse,
        Json,
    };
    let value = |name: &str| headers.get(name).and_then(|v| v.to_str().ok());
    if mso_shell_core::csrf::is_cross_origin_mutation(
        method.as_str(),
        value("sec-fetch-site"),
        value("origin"),
        value("host"),
        value("x-forwarded-host"),
        value("cookie"),
    ) {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error":"cross_origin_blocked"})),
        )
            .into_response();
    }
    (
        StatusCode::METHOD_NOT_ALLOWED,
        [(header::ALLOW, "GET, HEAD")],
        Json(serde_json::json!({"error":"Method Not Allowed"})),
    )
        .into_response()
}

async fn worker(
    method: axum::http::Method,
    headers: axum::http::HeaderMap,
    axum::extract::State(runtime): axum::extract::State<Arc<config::RuntimeInfo>>,
) -> axum::response::Response {
    use axum::{http::StatusCode, response::IntoResponse};
    if method != axum::http::Method::GET && method != axum::http::Method::HEAD {
        return read_only_rejection(method, headers);
    }
    service_worker::response(&runtime.build_id)
        .and_then(|reply| sys::into_response(reply).ok())
        .unwrap_or_else(|| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

pub(crate) const BODY_LIMIT: usize = 1024 * 1024;

pub(crate) fn body_limit_exceeded(headers: &axum::http::HeaderMap) -> bool {
    headers
        .get(axum::http::header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
        .is_some_and(|length| length > BODY_LIMIT as u64)
}

pub(crate) fn baseline_security(response: &mut axum::response::Response) {
    use axum::http::{header, HeaderName, HeaderValue};
    for (name, value) in [
        (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        (
            HeaderName::from_static("strict-transport-security"),
            "max-age=31536000",
        ),
        (
            HeaderName::from_static("permissions-policy"),
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)",
        ),
        (
            HeaderName::from_static("x-robots-tag"),
            "noindex, nofollow, noarchive",
        ),
    ] {
        if !response.headers().contains_key(&name) {
            response
                .headers_mut()
                .insert(name, HeaderValue::from_static(value));
        }
    }
}

static BODY_SLOTS: std::sync::OnceLock<tokio::sync::Semaphore> = std::sync::OnceLock::new();

pub(crate) fn bare_status(status: axum::http::StatusCode) -> axum::response::Response {
    use axum::{
        http::header,
        response::{IntoResponse, Response},
    };
    let mut response = Response::builder()
        .status(status)
        .header(header::CONNECTION, "close")
        .header(header::CACHE_CONTROL, "no-store")
        .body(axum::body::Body::empty())
        .unwrap_or_else(|_| status.into_response());
    baseline_security(&mut response);
    response
}

pub(crate) async fn guard_body(
    headers: &axum::http::HeaderMap,
    body: axum::body::Body,
) -> Result<axum::body::Bytes, axum::response::Response> {
    if body_limit_exceeded(headers) {
        return Err(body_too_large());
    }
    let declared_length = headers
        .get(axum::http::header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok());
    let has_body = headers.contains_key(axum::http::header::TRANSFER_ENCODING)
        || declared_length.is_some_and(|length| length > 0);
    if !has_body {
        return Ok(axum::body::Bytes::new());
    }
    let slots = BODY_SLOTS.get_or_init(|| tokio::sync::Semaphore::new(64));
    let Ok(permit) = slots.try_acquire() else {
        return Err(bare_status(axum::http::StatusCode::TOO_MANY_REQUESTS));
    };
    match tokio::time::timeout(
        std::time::Duration::from_secs(15),
        axum::body::to_bytes(body, BODY_LIMIT),
    )
    .await
    {
        Ok(Ok(bytes)) => {
            drop(permit);
            Ok(bytes)
        }
        Ok(Err(_)) => {
            drop(permit);
            Err(body_too_large())
        }
        Err(_) => {
            drop(permit);
            Err(bare_status(axum::http::StatusCode::REQUEST_TIMEOUT))
        }
    }
}

pub(crate) fn body_too_large() -> axum::response::Response {
    bare_status(axum::http::StatusCode::PAYLOAD_TOO_LARGE)
}

/// Build the HTTP application. Unported paths answer `404 not_ported`.
pub fn app(
    runtime: Arc<config::RuntimeInfo>,
    bun: sys::BunOrigin,
    sessions: Arc<SessionSource>,
) -> Router {
    let installation = catalog::routes(sessions.clone(), bun.clone());
    let identity = Router::new()
        .route(mso_shell_core::ownership::AUDIT, any(history::read))
        .route("/api/v1/sys/audit/", any(history::read))
        .route(mso_shell_core::ownership::ACTIVITY, any(history::read))
        .route("/api/mcp/activity/", any(history::read))
        .route(AUTOMATION, any(automation::read))
        .route(&format!("{AUTOMATION}/"), any(automation::read))
        .route(SHELL_APPS, any(surfaces::read))
        .route(&format!("{SHELL_APPS}/"), any(surfaces::read))
        .route(
            "/api/v1/shell-apps/{id}/session",
            any(surfaces::session::read),
        )
        .route(
            "/api/v1/shell-apps/{id}/session/",
            any(surfaces::session::read),
        )
        .route(WORKFLOW_EMBEDS, any(surfaces::read))
        .route(&format!("{WORKFLOW_EMBEDS}/"), any(surfaces::read))
        .route(EDITOR, any(discovery::editor))
        .route(&format!("{EDITOR}/"), any(discovery::editor))
        .route(DEVICES, any(devices::read))
        .route(&format!("{DEVICES}/"), any(devices::read))
        .route(CHANNELS, any(channels::read))
        .route(&format!("{CHANNELS}/"), any(channels::read))
        .route(COMPOSIO_SESSION, any(composio_session::read))
        .route(&format!("{COMPOSIO_SESSION}/"), any(composio_session::read))
        .route(ACCOUNT, any(account::read))
        .route(&format!("{ACCOUNT}/"), any(account::read))
        .route(AGENT_PROFILES, any(agent_profiles::read))
        .route(&format!("{AGENT_PROFILES}/"), any(agent_profiles::read))
        .route(MEMORY, any(memory::read))
        .route(&format!("{MEMORY}/"), any(memory::read))
        .route(CAMOUFOX_SESSION, any(camoufox::read))
        .route(&format!("{CAMOUFOX_SESSION}/"), any(camoufox::read))
        .route(AUTH_ME, any(auth_me::read))
        .route(AGENT_CARD, any(agent_card::read))
        .route(&format!("{AGENT_CARD}/"), any(agent_card::read))
        .route(ARTCRAFT, any(artcraft::catalog))
        .route(&format!("{ARTCRAFT}/"), any(artcraft::catalog))
        .route(ARTCRAFT_JOBS, any(artcraft::jobs_list))
        .route(&format!("{ARTCRAFT_JOBS}/"), any(artcraft::jobs_list))
        .route("/api/v1/artcraft/jobs/{id}", any(artcraft::job_item))
        .route("/api/v1/artcraft/jobs/{id}/", any(artcraft::job_item))
        .route(ARTCRAFT_ARTIFACT, any(artcraft::artifact))
        .route(&format!("{ARTCRAFT_ARTIFACT}/"), any(artcraft::artifact))
        .route("/api/v1/features/{id}/asset/{*path}", any(reads::read))
        .route(FEATURES, any(features::read))
        .route(&format!("{FEATURES}/"), any(features::read))
        .route(STOCK, any(stock::read))
        .route(&format!("{STOCK}/"), any(stock::read))
        .route(PREFS, any(prefs::read))
        .route(&format!("{PREFS}/"), any(prefs::read))
        .route(mso_shell_core::ownership::APPS, any(apps::read))
        .route("/api/v1/apps/", any(apps::read))
        .route(mso_shell_core::changelog::PATH, any(auth_me::read))
        .route(mso_shell_core::ownership::STATUS, any(status::read))
        .route("/api/status/", any(status::read))
        .with_state((sessions.clone(), bun.clone()));
    let files = fs_files::ROUTES
        .iter()
        .fold(Router::new(), |router, path| {
            router.route(path, any(auth_me::read_file))
        })
        .with_state(Arc::new(fs_files::FileReads::new(bun.clone())));
    let host_metrics = Router::new()
        .route(sys_api::STATS, any(sys::read))
        .route(sys_api::PROCESSES, any(sys::read))
        .with_state(bun);
    discovery::routes(sessions)
        .merge(host_metrics)
        .merge(identity)
        .merge(files)
        .route("/api/health", get(health::get_health))
        .route(MCP_CLIENT_METADATA, any(mcp_client::read))
        .route(&format!("{MCP_CLIENT_METADATA}/"), any(mcp_client::read))
        .route(service_worker::PATH, any(worker))
        .route("/api/sw/", any(worker))
        .route("/sw.js", get(worker))
        .fallback(routes::not_ported)
        .with_state(runtime)
        .merge(installation)
}
