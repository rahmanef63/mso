//! Viewer read only. The Bun store owns all writes, including update automation.
use std::{
    env, fs,
    io::Read,
    path::PathBuf,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{Check, SessionSource};
use mso_shell_core::{ownership::PREFS, proxy::ProxyResponse};

use crate::{auth_me::answer, status::join_home, sys::BunOrigin};

fn path(home: &str, configured: Option<&str>) -> PathBuf {
    match configured {
        None => PathBuf::from(home).join(".mso/prefs.json"),
        Some("~") => home.into(),
        Some(s) => match s.strip_prefix("~/") {
            Some(rest) => join_home(home, rest).into(),
            None => s.into(),
        },
    }
}

fn document(bytes: &[u8]) -> Option<Vec<u8>> {
    let text = String::from_utf8_lossy(bytes);
    match serde_json::from_str::<serde_json::Value>(&text) {
        Ok(serde_json::Value::Object(_)) => {}
        // A valid JS document outside serde's numeric, nesting or Unicode
        // limits must not look like an empty store.
        Err(_) if serde_json::from_str::<&serde_json::value::RawValue>(&text).is_ok() => {
            return None
        }
        _ => return Some(b"{}".to_vec()),
    }
    // Keep the writer's ordering and number precision. Strip only formatting
    // whitespace from the validated object, leaving strings untouched.
    let (mut quoted, mut escaped) = (false, false);
    Some(
        text.bytes()
            .filter(|&b| {
                if !escaped && b == b'"' {
                    quoted = !quoted;
                }
                escaped = !escaped && b == b'\\';
                quoted || !b.is_ascii_whitespace()
            })
            .collect(),
    )
}

fn load() -> Option<Vec<u8>> {
    let home = env::var("HOME").ok()?;
    let configured = env::var_os("OS_PREFS_PATH")
        .map(|s| s.into_string())
        .transpose()
        .ok()?;
    let file = path(&home, configured.as_deref());
    // Resolve relative overrides in Bun's working directory, never ours.
    if !file.is_absolute() && !file.as_os_str().is_empty() {
        return None;
    }
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    let file = match options.open(file) {
        Ok(file) => file,
        #[cfg(target_os = "linux")]
        Err(e) if e.raw_os_error() == Some(nix::libc::ELOOP) => return None,
        Err(_) => return Some(b"{}".to_vec()),
    };
    if !file.metadata().ok()?.is_file() {
        return Some(b"{}".to_vec());
    }
    const LIMIT: u64 = 4 * 1024 * 1024;
    let mut bytes = Vec::new();
    if file.take(LIMIT + 1).read_to_end(&mut bytes).is_err() {
        return Some(b"{}".to_vec());
    }
    if bytes.len() as u64 > LIMIT {
        return None;
    }
    document(&bytes)
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method == Method::POST {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let mut response = if method == Method::GET || method == Method::HEAD {
        let target = uri
            .query()
            .map_or_else(|| PREFS.to_owned(), |q| format!("{PREFS}?{q}"));
        answer(bun, Method::GET, target, headers, move |_, req| {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
            let (status, body) =
                match mso_session::check(&sessions, req.host, req.cookie, now.as_millis() as f64) {
                    Check::SignedIn(_) => (200, load()?),
                    Check::SignedOut => (401, br#"{"error":"Unauthorized"}"#.to_vec()),
                    Check::AskBun(_) => return None,
                };
            Some(ProxyResponse {
                status,
                content_type: "application/json".into(),
                extra_headers: vec![("X-MSO-Native-Handler".into(), "prefs".into())],
                body,
            })
        })
        .await
    } else {
        let mut reply = super::read_only_rejection(method, headers);
        if reply.status() == StatusCode::METHOD_NOT_ALLOWED {
            reply
                .headers_mut()
                .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD, POST"));
        }
        reply
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("prefs"));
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

    #[test]
    fn resolves_only_the_documented_home_prefix() {
        let resolve = |s| path("/home/test", s);
        assert_eq!(resolve(None), PathBuf::from("/home/test/.mso/prefs.json"));
        assert_eq!(resolve(Some("~")), PathBuf::from("/home/test"));
        assert_eq!(
            resolve(Some("~//sub/../other")),
            PathBuf::from("/home/test/other")
        );
        assert_eq!(resolve(Some("/other")), PathBuf::from("/other"));
        assert_eq!(resolve(Some("~other")), PathBuf::from("~other"));
    }

    #[test]
    fn preserves_unknown_fields_and_quoted_whitespace() {
        let raw = br#"{ "z": [ "a \" b", "\\", "  " ], "a": true }"#;
        assert_eq!(
            document(raw).unwrap(),
            br#"{"z":["a \" b","\\","  "],"a":true}"#
        );
        for bad in ["{", "null", "0", "true", "[]", "{}", "{}{}"] {
            assert_eq!(document(bad.as_bytes()).unwrap(), b"{}");
        }
        assert_eq!(document(br#"{"a":1e400}"#), None);
    }
}
