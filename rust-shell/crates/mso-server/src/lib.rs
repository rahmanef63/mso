//! Rust port of the MSO API server.
//!
//! The Bun process (`scripts/server.mjs` + `app/**/route.ts`) is being replaced route
//! group by route group. Each group is recorded against Bun with rust-anything, ported
//! here, and only switched over once its gate passes. See `docs/RUST-PORT.md`.
//!
//! Native today: `GET /api/health`, the host metrics group in [`sys`], and
//! [`auth_me`] with the file reads. [`routes`] has
//! the ownership table, [`config`] resolves the state directory and [`fixture`] writes a
//! synthetic `~/.mso`.

pub mod auth_me;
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
use mso_session::SessionSource;
use mso_shell_core::{fs_files, ownership::AUTH_ME, sys_api};

/// Build the HTTP application. Unported paths answer `404 not_ported`.
pub fn app(
    runtime: Arc<config::RuntimeInfo>,
    bun: sys::BunOrigin,
    sessions: Arc<SessionSource>,
) -> Router {
    let identity = Router::new()
        .route(AUTH_ME, any(auth_me::read))
        .with_state((sessions, bun.clone()));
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
    Router::new()
        .merge(host_metrics)
        .merge(identity)
        .merge(files)
        .route("/api/health", get(health::get_health))
        .fallback(routes::not_ported)
        .with_state(runtime)
}
