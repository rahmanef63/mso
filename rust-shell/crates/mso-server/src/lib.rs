//! Rust port of the MSO API server.
//!
//! The Bun process (`scripts/server.mjs` + `app/**/route.ts`) is being replaced route
//! group by route group. Each group is recorded against Bun with rust-anything, ported
//! here, and only switched over once its gate passes. See `docs/RUST-PORT.md`.
//!
//! Native today: `GET /api/health` and the host metrics group in [`sys`]. [`routes`] has
//! the ownership table, [`config`] resolves the state directory and [`fixture`] writes a
//! synthetic `~/.mso`.

pub mod config;
pub mod fixture;
pub mod health;
pub mod routes;
pub mod sys;

use std::sync::Arc;

use axum::{
    routing::{any, get},
    Router,
};
use mso_shell_core::sys_api;

/// Build the HTTP application. Unported paths answer `404 not_ported`.
pub fn app(runtime: Arc<config::RuntimeInfo>, bun: sys::BunOrigin) -> Router {
    let host_metrics = Router::new()
        .route(sys_api::STATS, any(sys::read))
        .route(sys_api::PROCESSES, any(sys::read))
        .with_state(bun);
    Router::new()
        .merge(host_metrics)
        .route("/api/health", get(health::get_health))
        .fallback(routes::not_ported)
        .with_state(runtime)
}
