//! The host metrics route group: `GET /api/v1/sys/stats` and `GET /api/v1/sys/processes`.
//!
//! Used by the shell host and by `mso-server`, so both give the same answer. Bun still
//! decides whether the session may read the route (`native_auth`), although `mso-session`
//! can check one: `docs/RUST-PORT.md` moves that decision separately.

use crate::native_auth;
use crate::origin::HostOrigin;
use crate::proxy::ProxyResponse;
use crate::{sys_metrics, sys_procs};

pub const STATS: &str = "/api/v1/sys/stats";
pub const PROCESSES: &str = "/api/v1/sys/processes";

pub fn is_sys_read(path: &str) -> bool {
    path == STATS || path == PROCESSES
}

/// Answers one request for a path that `is_sys_read` accepts.
pub fn respond(
    api_origin: Option<&HostOrigin>,
    method: &str,
    path: &str,
    cookie: Option<&str>,
) -> ProxyResponse {
    if let Some(denied) = native_auth::refuse(api_origin, method, path, cookie) {
        return denied;
    }
    let (handler, body) = if path == STATS {
        ("sys_metrics", sys_metrics::read_linux_snapshot().map(|snapshot| snapshot.to_json()))
    } else {
        ("sys_procs", sys_procs::read_linux_processes().map(|list| sys_procs::processes_to_json(&list)))
    };
    let (status, body) = match body {
        Ok(body) => (200, body),
        // The reason goes to the log and the client gets Bun's generic message.
        Err(reason) => {
            eprintln!("[{path}] {reason}");
            (500, r#"{"error":"Operation failed"}"#.to_string())
        }
    };
    ProxyResponse {
        status,
        content_type: "application/json".into(),
        extra_headers: vec![
            ("X-MSO-Native-Handler".into(), handler.into()),
            ("Cache-Control".into(), "no-store".into()),
        ],
        body: body.into_bytes(),
    }
}
