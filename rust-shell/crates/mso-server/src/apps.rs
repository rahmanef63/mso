//! Host-managed runtime apps are currently empty. The remote installation
//! catalog is a separate, owner-only Bun route.
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, Uri},
    response::Response,
};
use mso_session::{Check, Role, SessionSource};
use mso_shell_core::{ownership::APPS, proxy::ProxyResponse};

use crate::{auth_me::answer, sys::BunOrigin};

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut response = if method == Method::GET || method == Method::HEAD {
        list(sessions, bun, uri, headers).await
    } else {
        let mut response = super::read_only_rejection(method, headers);
        response
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("apps"));
        response
    };
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

async fn list(
    sessions: Arc<SessionSource>,
    bun: BunOrigin,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    // Axum strips the body on HEAD. A fallback must preserve the requested path:
    // requiredRoleForRequest grants viewer access only to the exact spelling.
    let viewer_read = uri.path() == APPS;
    answer(
        bun,
        Method::GET,
        uri.to_string(),
        headers,
        move |_, request| {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
            let allowed = match mso_session::check(
                &sessions,
                request.host,
                request.cookie,
                now.as_millis() as f64,
            ) {
                Check::SignedIn(user) => viewer_read || user.role == Role::Owner,
                Check::SignedOut => false,
                Check::AskBun(_) => return None,
            };
            Some(ProxyResponse {
                status: if allowed { 200 } else { 401 },
                content_type: "application/json".into(),
                extra_headers: vec![("X-MSO-Native-Handler".into(), "apps".into())],
                body: if allowed {
                    b"[]".to_vec()
                } else {
                    br#"{"error":"unauthorized"}"#.to_vec()
                },
            })
        },
    )
    .await
}
