//! Standalone GET only. Never relay an uncertain owner request or rotate a
//! policy. The installed server still delegates this path to Bun.
use crate::{discovery::cockpit_host, reads::error, sys::BunOrigin};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{device_list, DeviceList, SessionSource};
use std::{sync::Arc, time::SystemTime};

fn checked<T>(
    headers: HeaderMap,
    denied: T,
    verify: impl FnOnce(&str, Option<&str>) -> Option<T>,
) -> Option<T> {
    let host = headers.get(header::HOST)?.to_str().ok()?;
    if headers.get_all(header::HOST).iter().count() != 1 || !cockpit_host(host) {
        return None;
    }
    if std::env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
        return Some(denied);
    }
    crate::config::owner_home()?;
    if let Some(path) = std::env::var_os("OS_DEVICE_STORE") {
        // A second slash after ~ can discard HOME in Path::join.
        if path.to_str()?.starts_with("~//") {
            return None;
        }
    }
    let mut cookies = headers.get_all(header::COOKIE).iter();
    let cookie = cookies.next().map(|s| s.to_str()).transpose().ok()?;
    if cookies.next().is_some() {
        return None;
    }
    verify(host, cookie)
}

fn clock() -> Option<u64> {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .ok()?
        .as_millis()
        .try_into()
        .ok()
}

pub(super) fn access(sessions: &SessionSource, headers: HeaderMap) -> Option<mso_session::Access> {
    checked(headers, mso_session::Access::Anonymous, |host, cookie| {
        mso_session::verified_access(sessions, host, cookie, clock)
    })
}

pub(super) fn editor_owner(sessions: &SessionSource, headers: HeaderMap) -> Option<bool> {
    checked(headers, false, |host, cookie| {
        mso_session::verified_owner(sessions, host, cookie, clock)
    })
}

fn list(sessions: &SessionSource, headers: HeaderMap) -> Option<DeviceList> {
    checked(headers, DeviceList::Forbidden, |host, cookie| {
        device_list(sessions, host, cookie, clock)
    })
}

// Only controls which error to return for unsupported methods. Never
// authorize a write. Bun tests cookie presence, including __Host-session.
pub(super) fn rejected(method: Method, headers: HeaderMap) -> Response {
    let value = |name: &str| headers.get(name).and_then(|h| h.to_str().ok());
    let same_origin = || {
        if let Some(site) = value("sec-fetch-site").filter(|s| !s.is_empty()) {
            return matches!(site, "same-origin" | "none");
        }
        if let Some(origin) = value("origin").filter(|s| !s.is_empty()) {
            let Ok(url) = reqwest::Url::parse(origin) else {
                return false;
            };
            let Some(host) = url.host_str() else {
                return false;
            };
            let actual = url
                .port()
                .map_or_else(|| host.to_owned(), |p| format!("{host}:{p}"));
            return value("x-forwarded-host").or_else(|| value("host")) == Some(actual.as_str());
        }
        value("cookie").is_some_and(|s| {
            s.split(';').any(|pair| {
                pair.split_once('=')
                    .is_some_and(|(key, _)| matches!(key.trim(), "__Host-session" | "session"))
            })
        })
    };
    if mso_shell_core::csrf::is_mutating_method(method.as_str()) && !same_origin() {
        return error(StatusCode::FORBIDDEN, "cross_origin_blocked");
    }
    (
        [(header::ALLOW, "GET, HEAD, POST")],
        error(StatusCode::METHOD_NOT_ALLOWED, "Method Not Allowed"),
    )
        .into_response()
}

pub(crate) async fn read(
    State((sessions, _)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method == Method::POST {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let reply = if matches!(method, Method::GET | Method::HEAD) {
        match tokio::task::spawn_blocking(move || list(&sessions, headers)).await {
            Ok(Some(DeviceList::Public(bytes))) => (
                [
                    (header::CONTENT_TYPE, "application/json"),
                    (header::CACHE_CONTROL, "no-store"),
                ],
                Body::from(bytes),
            )
                .into_response(),
            Ok(Some(DeviceList::Forbidden)) => error(StatusCode::FORBIDDEN, "Owner role required"),
            _ => return StatusCode::BAD_GATEWAY.into_response(),
        }
    } else {
        rejected(method, headers)
    };
    crate::discovery::secured("devices", reply)
}
