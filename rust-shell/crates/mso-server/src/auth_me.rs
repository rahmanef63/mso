//! `GET /api/auth/me`. The session check is shared with the shell host (`mso_session`);
//! this module connects it to axum and sends what only Bun can answer to Bun.

use std::sync::Arc;

use axum::{
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::SessionSource;
use mso_shell_core::proxy::{forward_api_request, ForwardRequest};

use crate::sys::{into_response, BunOrigin};

pub async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    // The files and the request to Bun block, so they stay off the async workers.
    let reply = tokio::task::spawn_blocking(move || {
        let text = |name| headers.get(name).and_then(|value| value.to_str().ok());
        let request = ForwardRequest {
            method: method.as_str(),
            target: uri.path(),
            host: text(header::HOST),
            cookie: text(header::COOKIE),
            authorization: None,
            content_type: None,
            accept: None,
            origin: None,
            sec_fetch_site: None,
            body: &[],
        };
        mso_session::respond(&sessions, &request)
            .or_else(|| Some(forward_api_request(bun.as_ref()?, &request)))
    })
    .await;
    match reply {
        Ok(Some(reply)) => into_response(reply)
            .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response()),
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}
