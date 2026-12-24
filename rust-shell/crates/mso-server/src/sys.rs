//! Host metrics. The handler is shared with the shell host (`mso_shell_core::sys_api`);
//! this module only connects it to axum.

use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_shell_core::{origin::HostOrigin, proxy::ProxyResponse, sys_api};

/// Bun's loopback origin, which still checks every session.
pub type BunOrigin = Option<HostOrigin>;

pub async fn read(
    State(bun): State<BunOrigin>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let cookie = match headers.get(header::COOKIE).map(|value| value.to_str()) {
        Some(Ok(cookie)) => Some(cookie.to_owned()),
        _ => None,
    };
    // The session check and the /proc reads block, so they stay off the async workers.
    let reply = tokio::task::spawn_blocking(move || {
        sys_api::respond(bun.as_ref(), method.as_str(), uri.path(), cookie.as_deref())
    })
    .await;
    match reply.map(into_response) {
        Ok(Ok(response)) => response,
        _ => StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    }
}

pub(crate) fn into_response(reply: ProxyResponse) -> Result<Response, axum::http::Error> {
    let mut response = Response::builder()
        .status(reply.status)
        .header(header::CONTENT_TYPE, reply.content_type);
    for (name, value) in reply.extra_headers {
        response = response.header(name, value);
    }
    response.body(Body::from(reply.body))
}
