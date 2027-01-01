//! Public OAuth discovery on the standalone development server.
use axum::{
    body::Body,
    http::{Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::any,
    Router,
};
use mso_shell_core::ownership::DISCOVERY_OPTIONS;
use std::env;

const CORS: [(&str, &str); 4] = [
    ("access-control-allow-origin", "*"),
    ("access-control-allow-methods", "GET, OPTIONS"),
    (
        "access-control-allow-headers",
        "Content-Type, Authorization",
    ),
    ("access-control-max-age", "86400"),
];

pub(crate) fn routes<S: Clone + Send + Sync + 'static>() -> Router<S> {
    DISCOVERY_OPTIONS.iter().fold(Router::new(), |app, path| {
        app.route(path, any(read))
            .route(&format!("{path}/"), any(read))
    })
}

fn enabled() -> bool {
    env::var("OS_MCP_ENABLED").as_deref() == Ok("1")
        && env::var("NEXT_PUBLIC_OS_DEMO").as_deref() != Ok("1")
}

async fn read(method: Method, uri: Uri) -> Response {
    if method != Method::OPTIONS {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let response = if enabled() {
        (StatusCode::NO_CONTENT, CORS).into_response()
    } else {
        (StatusCode::NOT_FOUND, Body::from("Not Found")).into_response()
    };
    (
        [
            ("x-content-type-options", "nosniff"),
            ("x-mso-native-handler", "oauth_discovery"),
        ],
        response,
    )
        .into_response()
}
