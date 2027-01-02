//! Owner-only `GET /api/v1/integrations/composio/session`. Reports only the
//! stored Composio key kind; values never leave the reader.
use crate::integrations::{self, Error as IntegrationError, Selection};
use crate::jsjson::{self, J};
use crate::{discovery, routes, sys::BunOrigin};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::SessionSource;
use std::sync::Arc;

fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    form_urlencoded::parse(query.unwrap_or("").as_bytes())
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}

fn selection(
    home: &str,
    user: Option<String>,
    connection: Option<String>,
) -> integrations::Result<J> {
    let state = integrations::read_state(home)?;
    let user_value = user.map(J::Str);
    let user = integrations::identity(user_value.as_ref(), "user")?;
    let connection_value = connection.map(J::Str);
    let connection = integrations::identity(connection_value.as_ref(), "connection")?;
    let selected = integrations::select_connection(
        &state,
        "composio",
        Selection {
            user: Some(&user),
            connection: Some(&connection),
        },
    )?;
    if integrations::source_of(&selected.connection) != "direct" {
        return Err(integrations::api(
            "external_source_requires_own_executor",
            409,
        ));
    }
    let (_, backing) = integrations::resolve_shared(&state, &selected.user, &selected.connection)?;
    let values = integrations::values_of(&backing)?;
    Ok(J::obj(vec![(
        "keyKind",
        integrations::composio_key_kind(&values),
    )]))
}

fn json(status: StatusCode, value: &J) -> Response {
    let body = jsjson::to_string(value).unwrap_or_else(|| "null".to_owned());
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "no-store, private")
        .header("referrer-policy", "no-referrer")
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

enum Outcome {
    Ok(J),
    Denied,
    Failed(StatusCode, String),
}

pub(crate) async fn read(
    State((sessions, _)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    const MARKER: &str = "composio_session";
    if let Err(response) = discovery::settings_edge(&method, &uri, &headers, MARKER) {
        return response;
    }
    if !matches!(method, Method::GET | Method::HEAD) {
        let rejected = crate::devices::rejected(method.clone(), headers.clone());
        if method == Method::POST && rejected.status() != StatusCode::FORBIDDEN {
            return routes::not_ported(uri).await.into_response();
        }
        return discovery::secured(MARKER, rejected);
    }
    let user = query_param(uri.query(), "user");
    let connection = query_param(uri.query(), "connection");
    let decision = tokio::task::spawn_blocking(move || -> Option<Outcome> {
        let allowed = crate::devices::owner(&sessions, headers)?;
        if !allowed {
            return Some(Outcome::Denied);
        }
        let home = crate::config::owner_home()?;
        Some(match selection(&home, user, connection) {
            Ok(value) => Outcome::Ok(value),
            Err(IntegrationError::Api { code, status }) => {
                let status = StatusCode::from_u16(status).unwrap_or(StatusCode::BAD_REQUEST);
                Outcome::Failed(status, code)
            }
            Err(IntegrationError::Unexpected) => Outcome::Failed(
                StatusCode::BAD_GATEWAY,
                "composio_session_failed".to_owned(),
            ),
        })
    })
    .await;
    let Ok(decision) = decision else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let Some(outcome) = decision else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let response = match outcome {
        Outcome::Ok(value) => json(StatusCode::OK, &value),
        Outcome::Denied => json(
            StatusCode::FORBIDDEN,
            &J::obj(vec![("error", J::str("owner_required"))]),
        ),
        Outcome::Failed(status, code) => json(status, &J::obj(vec![("error", J::str(code))])),
    };
    discovery::secured(MARKER, response)
}
