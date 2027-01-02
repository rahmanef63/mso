//! The fallback for routes that Bun still owns. The ownership table lives in
//! `mso_shell_core::ownership`, because the shell host dispatches from it too.

use axum::{
    http::{header, StatusCode, Uri},
    response::{IntoResponse, Response},
    Json,
};
use serde_json::json;

pub use mso_shell_core::ownership::{owner_of, Owner, ROUTES};

/// Fallback for paths this server does not serve yet.
pub async fn not_ported(uri: Uri) -> Response {
    let mut response = (
        StatusCode::NOT_FOUND,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "error": "not_ported", "path": uri.path(), "owner": "bun" })),
    )
        .into_response();
    crate::baseline_security(&mut response);
    response
}
