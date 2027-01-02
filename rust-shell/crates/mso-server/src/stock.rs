//! Viewer search. Only the provider transport is substituted in differential tests.
mod provider;
#[cfg(test)]
mod tests;
use crate::{reads::error, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Json,
};
use mso_session::{Check, SessionSource};
use serde::Serialize;
use std::{sync::Arc, time::SystemTime};

fn settings() -> (String, bool) {
    #[cfg(test)]
    if let Ok(pair) = tests::PROBE.try_with(|p| (p.key.clone(), p.demo)) {
        return pair;
    }
    (
        std::env::var("OS_UNSPLASH_ACCESS_KEY").unwrap_or_default(),
        std::env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1"),
    )
}

async fn allowed(sessions: Arc<SessionSource>, headers: HeaderMap) -> Option<bool> {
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
            Check::SignedIn(_) => Some(true),
            Check::SignedOut => Some(false),
            Check::AskBun(_) => None,
        }
    })
    .await
    .ok()?
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut native = true;
    let mut reply = if matches!(method, Method::GET | Method::HEAD) {
        let (key, demo) = settings();
        match if demo {
            Some(false)
        } else {
            allowed(sessions, headers.clone()).await
        } {
            Some(true) => search(uri.query().unwrap_or_default(), &key).await,
            Some(false) => error(StatusCode::UNAUTHORIZED, "unauthorized"),
            None => {
                native = false;
                let target = uri.path_and_query().unwrap().as_str().to_owned();
                crate::auth_me::answer(bun, Method::GET, target, headers, |_, _| None).await
            }
        }
    } else {
        crate::read_only_rejection(method, headers)
    };
    if native {
        reply
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("stock"));
    }
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}

fn page(s: &str) -> String {
    let s = s.trim_matches(crate::reads::js_space);
    let lower = s.to_ascii_lowercase();
    let radix = [("0x", 16), ("0o", 8), ("0b", 2)]
        .into_iter()
        .find(|(p, _)| lower.starts_with(p));
    let n = if let Some((_, base)) = radix {
        s[2..]
            .chars()
            .try_fold(0., |n, c| Some(n * base as f64 + c.to_digit(base)? as f64))
    } else if s == "Infinity" || s == "+Infinity" {
        Some(f64::INFINITY)
    } else if s.contains(['i', 'I']) {
        None
    } else {
        s.parse::<f64>().ok()
    }
    .unwrap_or(1.)
    .trunc()
    .max(1.);
    if n.is_infinite() {
        "Infinity".into()
    } else if n >= 1e21 {
        format!("{n:e}").replace('e', "e+")
    } else {
        n.to_string()
    }
}

#[derive(Serialize)]
struct Results {
    results: Vec<provider::Item>,
}

async fn search(query: &str, key: &str) -> Response {
    let get = |k| {
        form_urlencoded::parse(query.as_bytes())
            .find(|(name, _)| name == k)
            .map(|(_, value)| value)
            .unwrap_or_default()
    };
    let raw = get("q");
    let q = raw.trim_matches(crate::reads::js_space);
    if q.is_empty() {
        return error(StatusCode::BAD_REQUEST, "Invalid request: q");
    }
    match provider::search(
        q,
        &page(&get("page")),
        key.trim_matches(crate::reads::js_space),
    )
    .await
    {
        Some(results) => Json(Results { results }).into_response(),
        None => error(StatusCode::BAD_GATEWAY, "Stock search failed"),
    }
}
