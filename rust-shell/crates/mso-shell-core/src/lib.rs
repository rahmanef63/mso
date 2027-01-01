pub mod apple_shell;
mod asset_response;
pub mod assets;
pub mod changelog;
pub mod csp;
pub mod csrf;
pub mod desktop;
pub mod fs_files;
pub mod fs_jail;
pub mod http;
pub mod managed;
pub mod mcp_policy;
mod native_auth;
pub mod origin;
pub mod ownership;
pub mod proxy;
pub mod server;
pub mod service_worker;
mod setup_cors;
pub mod sse;
pub mod sys_api;
pub mod sys_metrics;
pub mod sys_procs;
pub mod ws;

/// Use the same immutable build identity as the native /healthz response.
pub fn build_sha() -> Option<&'static str> {
    env!("MSO_RUST_BUILD_SHA_JSON")
        .strip_prefix('"')?
        .strip_suffix('"')
}
