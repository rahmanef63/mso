//! `GET /api/health`, ported from `app/api/health/handler.ts`.
//!
//! Public liveness probe with no auth. Same keys in the same order as Bun, and
//! `Cache-Control: no-store`. Demo builds omit host uptime and add `demo: true`.

use std::sync::Arc;

use axum::{
    extract::State,
    http::{header, StatusCode},
    response::{IntoResponse, Response},
};
use serde::Serialize;

use crate::config::RuntimeInfo;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Health<'a> {
    status: &'static str,
    service: &'static str,
    build_id: &'a str,
    build_sha: Option<&'a str>,
    runtime_instance_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    uptime: Option<u64>,
    version: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    demo: Option<bool>,
}

/// The response body for a runtime. Uptime is whole seconds, rounded like `Math.round`.
pub fn health_body(info: &RuntimeInfo) -> Health<'_> {
    Health {
        status: "ok",
        service: "mso",
        build_id: &info.build_id,
        build_sha: info.build_sha.as_deref(),
        runtime_instance_id: info.runtime_instance_id.as_deref(),
        uptime: (!info.demo).then(|| info.started.elapsed().as_secs_f64().round() as u64),
        version: &info.version,
        demo: info.demo.then_some(true),
    }
}

pub async fn get_health(State(info): State<Arc<RuntimeInfo>>) -> Response {
    // Serialize the struct directly: a serde_json::Value would sort the keys.
    match serde_json::to_vec(&health_body(&info)) {
        Ok(body) => (
            [
                (header::CACHE_CONTROL, "no-store"),
                (header::CONTENT_TYPE, "application/json"),
            ],
            body,
        )
            .into_response(),
        Err(_) => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}
