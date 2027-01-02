//! `GET /api/auth/me` and the file reads. The handlers are shared with the shell host
//! (`mso_session`, `mso_shell_core::fs_files`); this module connects them to axum and sends
//! what only Bun can answer to Bun.

use std::sync::Arc;

use axum::{
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::SessionSource;
use mso_shell_core::{
    fs_files::{FileAnswer, FileReads},
    origin::HostOrigin,
    proxy::{forward_api_request, ForwardRequest, ProxyResponse},
};

use crate::sys::{into_response, BunOrigin};

pub async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let target = uri.path().to_owned();
    let changelog = uri.path() == mso_shell_core::changelog::PATH;
    answer(bun, method, target, headers, move |origin, request| {
        if changelog {
            mso_shell_core::changelog::respond(origin, request)
        } else {
            mso_session::respond(&sessions, request)
        }
    })
    .await
}

pub async fn read_file(
    State(files): State<Arc<FileReads>>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let ranges: Vec<_> = headers
        .get_all(header::RANGE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .collect();
    let range = (!ranges.is_empty()).then(|| ranges.join(", "));
    let bun = files.bun().cloned();
    answer(
        bun,
        method,
        uri.to_string(),
        headers,
        move |bun, request| {
            match files.respond(request, range.as_deref()) {
                FileAnswer::Reply(reply) => Some(reply),
                FileAnswer::Stream(file) => file.into_reply().ok(),
                // Here and not by the caller, so that a thumbnail keeps its slot.
                FileAnswer::Bun(_slot) => Some(forward_api_request(bun?, request)),
            }
        },
    )
    .await
}

fn forwarded_cookie(headers: &HeaderMap) -> Option<String> {
    let mut joined = String::new();
    for value in headers.get_all(header::COOKIE) {
        if !joined.is_empty() {
            joined.push_str("; ");
        }
        match std::str::from_utf8(value.as_bytes()) {
            Ok(text) => joined.push_str(text),
            Err(_) => joined.extend(value.as_bytes().iter().map(|&byte| char::from(byte))),
        }
    }
    (!joined.is_empty()).then_some(joined)
}

pub(crate) async fn answer(
    bun: BunOrigin,
    method: Method,
    target: String,
    headers: HeaderMap,
    native: impl FnOnce(Option<&HostOrigin>, &ForwardRequest<'_>) -> Option<ProxyResponse>
        + Send
        + 'static,
) -> Response {
    // The files and the request to Bun block, so they stay off the async workers.
    let reply = tokio::task::spawn_blocking(move || {
        let text = |name| headers.get(name).and_then(|value| value.to_str().ok());
        let cookie = forwarded_cookie(&headers);
        let request = ForwardRequest {
            method: method.as_str(),
            target: &target,
            host: text(header::HOST),
            cookie: cookie.as_deref(),
            authorization: None,
            content_type: None,
            accept: None,
            origin: None,
            sec_fetch_site: None,
            body: &[],
        };
        native(bun.as_ref(), &request)
            .or_else(|| Some(forward_api_request(bun.as_ref()?, &request)))
    })
    .await;
    match reply {
        Ok(Some(reply)) => into_response(reply)
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}
