//! Owner history reads only. Bun remains the writer and answers uncertain requests.
#[cfg(any(target_os = "linux", test))]
mod entries;
#[cfg(target_os = "linux")]
mod store;
#[cfg(test)]
mod tests;

use crate::{auth_me::answer, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, Uri},
    response::Response,
};
use mso_session::{Check, Role, SessionSource};
use mso_shell_core::{
    ownership::{ACTIVITY, AUDIT},
    proxy::ProxyResponse,
};
use std::{
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy, PartialEq, Eq)]
enum History {
    Audit,
    Activity,
}

impl History {
    fn entries(self, query: &str) -> Option<Vec<u8>> {
        #[cfg(target_os = "linux")]
        {
            let raw = store::read(self)?;
            entries::select(self, query, &raw)
        }
        #[cfg(not(target_os = "linux"))]
        {
            let _ = query;
            None
        }
    }
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut response = if method == Method::GET || method == Method::HEAD {
        let (kind, path) = if uri.path().trim_end_matches('/') == AUDIT {
            (History::Audit, AUDIT)
        } else {
            (History::Activity, ACTIVITY)
        };
        let target = uri
            .query()
            .map_or_else(|| path.to_owned(), |q| format!("{path}?{q}"));
        answer(bun, Method::GET, target, headers, move |_, req| {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
            // Only a live owner cookie qualifies. Check again on every request,
            // before opening a log. No bearer, forwarded identity or in-memory cache.
            let (status, body) =
                match mso_session::check(&sessions, req.host, req.cookie, now.as_millis() as f64) {
                    Check::SignedIn(user) if user.role == Role::Owner => {
                        (200, kind.entries(uri.query().unwrap_or_default())?)
                    }
                    Check::SignedIn(_) | Check::SignedOut => {
                        (401, br#"{"error":"unauthorized"}"#.to_vec())
                    }
                    Check::AskBun(_) => return None,
                };
            Some(ProxyResponse {
                status,
                content_type: "application/json".into(),
                extra_headers: vec![("X-MSO-Native-Handler".into(), "history".into())],
                body,
            })
        })
        .await
    } else {
        let mut reply = super::read_only_rejection(method, headers);
        reply
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("history"));
        reply
    };
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}
