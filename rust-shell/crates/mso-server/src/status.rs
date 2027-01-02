//! GET /api/status reports configuration, not a grant to access any path.
use std::{
    env,
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, Uri},
    response::Response,
};
use mso_session::{Check, SessionSource};
use mso_shell_core::{
    ownership::STATUS,
    proxy::{forward_api_request, ProxyResponse},
};
use serde::{Deserialize, Serialize};

use crate::{auth_me::answer, sys::BunOrigin};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Status {
    linux_user: String,
    read_roots: Vec<String>,
    write_roots: Vec<String>,
    current_access: String,
    public_exposure_warning: Option<String>,
}

// Match path.join on Linux for ~/ entries only. Never resolve symlinks or
// normalize configured literals. A leading slash in the suffix stays under home.
pub(crate) fn join_home(home: &str, suffix: &str) -> String {
    let mut joined = PathBuf::new();
    for part in Path::new(home)
        .components()
        .chain(Path::new(suffix).components())
    {
        match part {
            Component::RootDir if joined.as_os_str().is_empty() => joined.push("/"),
            Component::Normal(name) => joined.push(name),
            Component::ParentDir => {
                joined.pop();
            }
            _ => {}
        }
    }
    if suffix.ends_with('/') || (suffix.is_empty() && home.ends_with('/')) {
        joined.push("");
    }
    joined.to_string_lossy().into_owned()
}

fn roots(raw: &str, home: &str, first: &str) -> Vec<String> {
    // JS String.trim includes the BOM but excludes NEXT LINE.
    let trim = |c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}');
    if raw.trim_matches(trim).is_empty() {
        return vec![first.to_owned(), join_home(home, "projects")];
    }
    raw.split(':')
        .map(|s| s.trim_matches(trim))
        .filter(|s| !s.is_empty())
        .map(|s| {
            if s == "~" {
                home.to_owned()
            } else if let Some(rest) = s.strip_prefix("~/").or_else(|| s.strip_prefix("~\\")) {
                join_home(home, rest)
            } else {
                s.to_owned()
            }
        })
        .collect()
}

fn setting(key: &str, fallback: &str) -> Option<String> {
    match env::var(key) {
        Ok(value) => Some(value),
        Err(env::VarError::NotPresent) => Some(fallback.to_owned()),
        Err(env::VarError::NotUnicode(_)) => None,
    }
}

fn local_status() -> Option<Status> {
    let home = env::var("HOME").ok()?;
    if !cfg!(target_os = "linux") || !Path::new(&home).is_absolute() {
        return None;
    }
    let cwd = env::current_dir().ok()?;
    Some(Status {
        linux_user: setting("USER", "unknown")?,
        read_roots: roots(&setting("OS_FS_READ_ROOTS", "")?, &home, cwd.to_str()?),
        write_roots: roots(&setting("OS_FS_WRITE_ROOTS", "")?, &home, &home),
        current_access: String::new(),
        public_exposure_warning: None,
    })
}

// Forwarding hints only describe the connection. Session scope always uses Host.
fn posture(headers: &HeaderMap) -> (&'static str, Option<&'static str>) {
    let host = headers
        .get("x-forwarded-host")
        .or_else(|| headers.get(header::HOST))
        .and_then(|h| h.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if host.ends_with(".ts.net") || host.contains("tailnet") {
        ("Tailscale / private network", None)
    } else if ["x-forwarded-for", "x-forwarded-proto"]
        .iter()
        .any(|h| headers.get(*h).is_some_and(|v| !v.is_empty()))
    {
        (
            "Reverse proxy",
            Some("Confirm the proxy has HTTPS plus firewall, VPN, or an IP allowlist."),
        )
    } else {
        (
            "Direct",
            Some("Direct access detected. Do not expose the raw app port to the public internet."),
        )
    }
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut response = if method == Method::GET || method == Method::HEAD {
        let (access, warning) = posture(&headers);
        // Both spellings are viewer reads. The proxy allowlist requires the canonical path.
        let target = uri
            .query()
            .map_or_else(|| STATUS.to_owned(), |q| format!("{STATUS}?{q}"));
        answer(bun, Method::GET, target, headers, move |origin, request| {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
            let mut reply = ProxyResponse {
                status: 200,
                content_type: "application/json".into(),
                extra_headers: vec![("X-MSO-Native-Handler".into(), "status".into())],
                body: Vec::new(),
            };
            let local = match mso_session::check(
                &sessions,
                request.host,
                request.cookie,
                now.as_millis() as f64,
            ) {
                Check::SignedOut => {
                    reply.status = 401;
                    reply.body = br#"{"error":"Unauthorized"}"#.to_vec();
                    return Some(reply);
                }
                Check::SignedIn(_) => local_status(),
                Check::AskBun(_) => None,
            };
            let mut status = if let Some(status) = local {
                status
            } else {
                // The proxy strips forwarded headers. Preserve Bun's authorization and
                // roots, then describe the original connection on successful reads only.
                reply = forward_api_request(origin?, request);
                if reply.status != 200 {
                    return Some(reply);
                }
                let Ok(status) = serde_json::from_slice(&reply.body) else {
                    return Some(reply);
                };
                status
            };
            status.current_access = access.to_owned();
            status.public_exposure_warning = warning.map(str::to_owned);
            reply.body = serde_json::to_vec(&status).ok()?;
            Some(reply)
        })
        .await
    } else {
        let mut reply = super::read_only_rejection(method, headers);
        reply
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("status"));
        reply
    };
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::routes::{owner_of, Owner};
    #[test]
    fn status_is_an_exact_read() {
        assert_eq!(owner_of("/api/status"), Owner::Rust);
        assert_eq!(owner_of("/api/status/extra"), Owner::Bun);
        assert_eq!(
            mso_shell_core::proxy::match_route_policy(STATUS)
                .unwrap()
                .methods,
            &["GET"]
        );
    }

    #[test]
    fn root_lists_keep_literals_duplicates_and_empty_lists() {
        let parse = |raw| roots(raw, "/home/u", "/work");
        assert_eq!(parse("\u{feff} "), ["/work", "/home/u/projects"]);
        assert!(parse(" : : ").is_empty());
        assert_eq!(
            parse(r" ~ :~\x:~//x:~/./a/../x/: :../unresolved:/a/../b:~/../../../etc"),
            [
                "/home/u",
                "/home/u/x",
                "/home/u/x",
                "/home/u/x/",
                "../unresolved",
                "/a/../b",
                "/etc"
            ]
        );
    }
}
