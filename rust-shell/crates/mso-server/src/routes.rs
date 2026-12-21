//! Which runtime owns each route while MSO moves from Bun to Rust.
//!
//! A group moves from [`Owner::Bun`] to [`Owner::Rust`] only after its rust-anything
//! gate and shadow run pass (`docs/RUST-PORT.md`). The same change updates the
//! forwarding rules in `mso-shell-host`, so one commit flips one group and one revert
//! flips it back.

use axum::{
    http::{header, StatusCode, Uri},
    response::IntoResponse,
    Json,
};
use serde_json::json;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Rust,
    Bun,
}

/// Exact paths, or prefixes ending in `/*`. The first match wins; anything unlisted
/// stays on Bun.
pub const ROUTES: &[(&str, Owner)] = &[("/api/health", Owner::Rust)];

/// The runtime that serves `path` today.
pub fn owner_of(path: &str) -> Owner {
    ROUTES
        .iter()
        .find(|(pattern, _)| match pattern.strip_suffix("/*") {
            Some(prefix) => {
                path == prefix
                    || path
                        .strip_prefix(prefix)
                        .is_some_and(|rest| rest.starts_with('/'))
            }
            None => *pattern == path,
        })
        .map_or(Owner::Bun, |(_, owner)| *owner)
}

/// Fallback for paths this server does not serve yet.
pub async fn not_ported(uri: Uri) -> impl IntoResponse {
    (
        StatusCode::NOT_FOUND,
        [(header::CACHE_CONTROL, "no-store")],
        Json(json!({ "error": "not_ported", "path": uri.path(), "owner": "bun" })),
    )
}
