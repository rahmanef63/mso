//! Read-only JSON metadata. Account updates and the separate icon resource stay in Bun.
mod profile;
use crate::{auth_me::answer, config::owner_home, status::join_home, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{Check, SessionSource};
use mso_shell_core::{ownership::ACCOUNT, proxy::ProxyResponse};
use std::{
    env, fs,
    io::{ErrorKind, Read},
    path::PathBuf,
    sync::Arc,
    time::SystemTime,
};

type Reply = (u16, Vec<u8>);

fn corrupt() -> Reply {
    (500, br#"{"error":"corrupt"}"#.to_vec())
}

fn load() -> Option<Reply> {
    let home = owner_home()?;
    let path = match env::var("OS_ACCOUNT_STORE") {
        Err(env::VarError::NotPresent) => PathBuf::from(&home).join(".mso/account.json"),
        Err(_) => return None,
        Ok(s) if s == "~" => home.into(),
        Ok(s) => match s.strip_prefix("~/") {
            Some(suffix) => join_home(&home, suffix).into(),
            None => s.into(),
        },
    };
    if !path.is_absolute() && !path.as_os_str().is_empty() {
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
    let file = match options.open(path) {
        Ok(f) => f,
        Err(e) if e.kind() == ErrorKind::NotFound => {
            return Some((
                200,
                br#"{"name":"Owner","icon":{"type":"preset","id":"user"}}"#.to_vec(),
            ))
        }
        #[cfg(target_os = "linux")]
        Err(e) if e.raw_os_error() == Some(nix::libc::ELOOP) => return None,
        Err(_) => return Some(corrupt()),
    };
    const LIMIT: u64 = 1024 * 1024;
    let mut bytes = Vec::new();
    if !file.metadata().ok()?.is_file() || file.take(LIMIT + 1).read_to_end(&mut bytes).is_err() {
        return Some(corrupt());
    }
    if bytes.len() as u64 > LIMIT {
        return None;
    }
    let raw = String::from_utf8_lossy(&bytes);
    let data = match serde_json::from_str(&raw) {
        Ok(data) => data,
        // JSON.parse can accept more than serde_json (lone surrogates, depth, numbers).
        Err(e)
            if raw.contains("\\u")
                || e.to_string().starts_with("recursion limit")
                || e.to_string().starts_with("number out of range") =>
        {
            return None
        }
        Err(_) => return Some(corrupt()),
    };
    match profile::parse(&data) {
        Some(profile) => Some((200, serde_json::to_vec(&profile).ok()?)),
        None => Some(corrupt()),
    }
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
    let read = matches!(method, Method::GET | Method::HEAD);
    let mut reply = if read {
        answer(bun, Method::GET, ACCOUNT.into(), headers, move |_, req| {
            let now = SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .ok()?;
            let (status, body) = if env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
                (403, br#"{"error":"demo"}"#.to_vec())
            } else {
                match mso_session::check(&sessions, req.host, req.cookie, now.as_millis() as f64) {
                    Check::SignedOut => (401, br#"{"error":"unauthorized"}"#.to_vec()),
                    Check::SignedIn(_) => load()?,
                    Check::AskBun(_) => return None,
                }
            };
            Some(ProxyResponse {
                status,
                content_type: "application/json".into(),
                body,
                extra_headers: vec![("x-mso-native-handler".into(), "account".into())],
            })
        })
        .await
    } else {
        let mut reply = crate::read_only_rejection(method, headers);
        if reply.status() == StatusCode::METHOD_NOT_ALLOWED {
            reply
                .headers_mut()
                .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD, POST"));
        }
        reply
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("account"));
        reply
    };
    if read {
        reply
            .headers_mut()
            .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}
