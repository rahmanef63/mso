//! Rust port of the MSO API server.
//!
//! The Bun process (`scripts/server.mjs` + `app/**/route.ts`) is being replaced route
//! group by route group. Each group is recorded against Bun with rust-anything, ported
//! here, and only switched over once its gate passes. See `docs/RUST-PORT.md`.
//!
//! Step 0 ships one native route (`GET /api/health`), the route ownership table in
//! [`routes`], the state directory resolver in [`config`] and a synthetic `~/.mso`
//! fixture in [`fixture`].

pub mod config;
pub mod fixture;
pub mod health;
pub mod routes;

use std::sync::Arc;

use axum::{routing::get, Router};

/// Build the HTTP application. Unported paths answer `404 not_ported`.
pub fn app(runtime: Arc<config::RuntimeInfo>) -> Router {
    Router::new()
        .route("/api/health", get(health::get_health))
        .fallback(routes::not_ported)
        .with_state(runtime)
}
