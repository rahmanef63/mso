//! The development server shares one snapshot per router, never an access decision.
use super::{Catalog, Denied, Snapshot};
use crate::{auth_me::answer, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    routing::any,
    Json, Router,
};
use mso_session::{Check, SessionSource};
use mso_shell_core::ownership::APP_CATALOG;
use serde_json::json;
use std::{sync::Arc, time::SystemTime};

#[derive(Clone)]
struct ReadState {
    sessions: Arc<SessionSource>,
    bun: BunOrigin,
    catalog: Arc<Catalog>,
}

pub(crate) fn routes(sessions: Arc<SessionSource>, bun: BunOrigin) -> Router {
    Router::new()
        .route(APP_CATALOG, any(read))
        .route(&format!("{APP_CATALOG}/"), any(read))
        .with_state(ReadState {
            sessions,
            bun,
            catalog: Arc::default(),
        })
}

async fn read(
    State(state): State<ReadState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut reply = if method == Method::GET || method == Method::HEAD {
        let mut reply = list(state, uri, headers).await;
        reply.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, private"),
        );
        reply
    } else {
        native(crate::read_only_rejection(method, headers))
    };
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}

fn native(mut reply: Response) -> Response {
    reply.headers_mut().insert(
        "x-mso-native-handler",
        HeaderValue::from_static("app-catalog"),
    );
    reply
}

async fn list(state: ReadState, uri: Uri, headers: HeaderMap) -> Response {
    let ReadState {
        sessions,
        bun,
        catalog,
    } = state;
    // Only the local session store blocks. Never hold a blocking worker for the HTTPS fetch.
    let supplied = (
        headers.get(header::HOST).cloned(),
        headers.get(header::COOKIE).cloned(),
    );
    let decision = tokio::task::spawn_blocking(move || {
        let Ok(now) = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH) else {
            return Check::AskBun("clock before epoch");
        };
        mso_session::check(
            &sessions,
            supplied.0.as_ref().and_then(|v| v.to_str().ok()),
            supplied.1.as_ref().and_then(|v| v.to_str().ok()),
            now.as_millis() as f64,
        )
    })
    .await;
    let Ok(check) = decision else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    respond(catalog.load(&check).await, bun, uri, headers).await
}

pub(super) async fn respond(
    result: Result<Snapshot, Denied>,
    bun: BunOrigin,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    native(match result {
        Ok(snapshot) => Json(snapshot).into_response(),
        Err(Denied::Unauthorized) => (
            StatusCode::UNAUTHORIZED,
            Json(json!({"error":"unauthorized"})),
        )
            .into_response(),
        Err(Denied::OwnerRequired) => (
            StatusCode::FORBIDDEN,
            Json(json!({"error":"owner_required"})),
        )
            .into_response(),
        Err(Denied::AskBun) => {
            return answer(bun, Method::GET, uri.to_string(), headers, |_, _| None).await
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{
        body::{to_bytes, Body},
        http::Request,
    };
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
    use mso_session::{Role, SignedIn};
    use ring::hmac;
    use std::time::Instant;
    use tower::ServiceExt;

    const SECRET: &str = "fixture-session-secret-for-the-shadow-comparison";

    fn cookie(id: u8) -> String {
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_millis();
        let data = json!({
            "issued_at": now-1000, "expires_at": now+3600000,
            "device_id": format!("f1c70000-0000-4000-8000-00000000000{id}"),
            "cookie_scope": "host", "cookie_epoch": "fixture-epoch-0000"
        });
        let body = URL_SAFE_NO_PAD.encode(data.to_string());
        let key = hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes());
        let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, body.as_bytes()));
        format!("__Host-session={body}.{signature}")
    }

    #[tokio::test]
    async fn warm_catalog_still_checks_each_device_and_strips_head_body() {
        let home = std::env::temp_dir().join(format!("mso-warm-catalog-{}", std::process::id()));
        crate::fixture::materialize(&home).unwrap();
        let sessions = SessionSource::new(&home.join(".mso"), None, |name| match name {
            "OS_SESSION_SECRET" => Some(SECRET.to_owned()),
            "OS_PUBLIC_ORIGIN" => Some("https://mso.example.com".to_owned()),
            _ => None,
        });
        let catalog = Arc::new(Catalog::default());
        let owner = Check::SignedIn(SignedIn {
            role: Role::Owner,
            device_id: "fixture".into(),
            device_label: "fixture".into(),
        });
        catalog.load_with(&owner, Instant::now, || async {
            Some(axum::http::Response::builder()
                .header(header::CONTENT_TYPE,"application/json")
                .body(br#"{"schema":"urn:manef:app-catalog:v1","schemaVersion":1,"entries":[{"kind":"managed","id":"hermes"}]}"#.to_vec())
                .unwrap().into())
        }).await.unwrap();
        let router = Router::new()
            .route(APP_CATALOG, any(read))
            .with_state(ReadState {
                sessions: Arc::new(sessions),
                bun: None,
                catalog,
            });
        for (id, method, status, expected) in [
            (
                1,
                "GET",
                200,
                r#"{"status":"remote","entries":[{"kind":"managed","id":"hermes"}]}"#,
            ),
            (3, "GET", 403, r#"{"error":"owner_required"}"#),
            (4, "GET", 401, r#"{"error":"unauthorized"}"#),
            (1, "HEAD", 200, ""),
        ] {
            let req = Request::builder()
                .method(method)
                .uri(format!("{APP_CATALOG}?category=all"))
                .header(header::HOST, "mso.example.com")
                .header(header::COOKIE, cookie(id))
                .body(Body::empty())
                .unwrap();
            let reply = router.clone().oneshot(req).await.unwrap();
            assert_eq!(reply.status(), status);
            assert_eq!(reply.headers()[header::CACHE_CONTROL], "no-store, private");
            assert_eq!(reply.headers()[header::X_CONTENT_TYPE_OPTIONS], "nosniff");
            assert_eq!(reply.headers()["x-mso-native-handler"], "app-catalog");
            assert_eq!(to_bytes(reply.into_body(), 4096).await.unwrap(), expected);
        }
        std::fs::remove_dir_all(home).unwrap();
    }
}
