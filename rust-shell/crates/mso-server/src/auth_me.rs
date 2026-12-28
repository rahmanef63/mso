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
    fs_files,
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
    answer(bun, method, target, headers, move |_, request| {
        mso_session::respond(&sessions, request)
    })
    .await
}

pub async fn read_file(
    State(bun): State<BunOrigin>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    answer(bun, method, uri.to_string(), headers, fs_files::respond).await
}

async fn answer(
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
        let request = ForwardRequest {
            method: method.as_str(),
            target: &target,
            host: text(header::HOST),
            cookie: text(header::COOKIE),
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
