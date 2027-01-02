//! Owner-only update schedule inspection. The command set has no mutation verbs.
#[cfg(target_os = "linux")]
mod state;
#[cfg(target_os = "linux")]
mod support;

use crate::{reads::error, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{Check, Role, SessionSource};
use mso_shell_core::ownership::AUTOMATION;
use std::{sync::Arc, time::SystemTime};

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method == Method::POST {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let mut native = true;
    let mut reply = if matches!(method, Method::GET | Method::HEAD) {
        let auth = owner(sessions, headers.clone()).await;
        let response = match auth {
            Some(false) => Some(error(StatusCode::UNAUTHORIZED, "unauthorized")),
            Some(true) => inspect().await,
            None => None,
        };
        match response {
            Some(r) => r,
            None => {
                native = false;
                crate::auth_me::answer(bun, Method::GET, AUTOMATION.into(), headers, |_, _| None)
                    .await
            }
        }
    } else {
        let mut r = crate::read_only_rejection(method, headers);
        if r.status() == StatusCode::METHOD_NOT_ALLOWED {
            r.headers_mut()
                .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD, POST"));
        }
        r
    };
    if native {
        reply.headers_mut().insert(
            "x-mso-native-handler",
            HeaderValue::from_static("automation"),
        );
    }
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}

async fn owner(sessions: Arc<SessionSource>, headers: HeaderMap) -> Option<bool> {
    if std::env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
        return Some(false);
    }
    tokio::task::spawn_blocking(move || {
        let text = |key| headers.get(key).and_then(|v| v.to_str().ok());
        let now = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .ok()?;
        match mso_session::check(
            &sessions,
            text(header::HOST),
            text(header::COOKIE),
            now.as_millis() as f64,
        ) {
            Check::SignedOut => Some(false),
            Check::AskBun(_) => None,
            Check::SignedIn(user) => Some(user.role == Role::Owner),
        }
    })
    .await
    .ok()?
}

#[cfg(not(target_os = "linux"))]
async fn inspect() -> Option<Response> {
    None
}

#[cfg(target_os = "linux")]
async fn inspect() -> Option<Response> {
    #[derive(serde::Serialize)]
    struct Schedule {
        prefs: state::Settings,
        timer: support::Timer,
        active: bool,
        last: state::Last,
        drift: Option<&'static str>,
        supported: bool,
        reason: Option<String>,
    }
    // Do not silently inspect the wrong checkout or search relative directories.
    let path = std::env::var_os("PATH")?;
    if std::env::split_paths(&path).any(|p| !p.is_absolute())
        || [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_COMMON_DIR",
            "GIT_INDEX_FILE",
        ]
        .iter()
        .any(|k| std::env::var_os(k).is_some())
    {
        return None;
    }
    let (prefs, last) = tokio::task::spawn_blocking(state::load).await.ok()??;
    let (timer, reason) = tokio::join!(support::timer(), support::reason());
    let Ok(reason) = reason else {
        return Some(error(StatusCode::INTERNAL_SERVER_ERROR, "Operation failed"));
    };
    let active = prefs.auto && timer.installed && timer.enabled;
    let drift = if prefs.auto && !active {
        Some(if timer.installed {
            "the nightly update timer is installed but not enabled — toggle it off and on to re-enable it"
        } else {
            "automatic updates are enabled in preferences but the timer is missing on this host — toggle it off and on to reinstall it"
        })
    } else if !prefs.auto && timer.active {
        Some("a nightly update timer is still scheduled although automatic updates are off — run mso update --auto off")
    } else {
        None
    };
    Some(
        axum::Json(Schedule {
            prefs,
            timer,
            active,
            last,
            drift,
            supported: reason.is_none(),
            reason,
        })
        .into_response(),
    )
}
