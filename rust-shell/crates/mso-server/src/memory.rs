//! Owner-only `GET /api/memory`. Reads the legacy owner memory store with the
//! same pinned path checks as `lib/agent/legacy-owner-memory.ts`. POST and DELETE
//! stay with Bun.
use crate::{discovery, ordered_json, routes, security_store, sys::BunOrigin};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{Role, SessionLookup, SessionSource};
use mso_shell_core::ownership::MEMORY;
use std::{
    env,
    fs::File,
    os::unix::fs::{FileExt, MetadataExt},
    path::PathBuf,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

const MARKER: &str = "memory";
const MAX_BYTES: u64 = 2 * 1024 * 1024;
const MAX_RECORDS: usize = 1000;
const MAX_TEXT_UNITS: usize = 500;
const MAX_SAFE_INTEGER: f64 = 9_007_199_254_740_991.0;

#[derive(Debug, Clone, PartialEq)]
struct Memory {
    id: String,
    text: ordered_json::Json,
    created_at: u64,
}

type StoreResult<T> = Result<T, ()>;

fn records(value: &ordered_json::Json) -> StoreResult<Vec<Memory>> {
    use ordered_json::Json;
    let Json::Array(rows) = value else {
        return Err(());
    };
    if rows.len() > MAX_RECORDS {
        return Err(());
    }
    let mut out = Vec::with_capacity(rows.len());
    for row in rows {
        let Json::Object(entries) = row else {
            return Err(());
        };
        let field = |name: &str| {
            entries
                .iter()
                .find(|(key, _)| key == name)
                .map(|(_, value)| value)
        };
        let id = match field("id") {
            Some(Json::String(id)) => id,
            _ => return Err(()),
        };
        let suffix = id.strip_prefix("mem_").ok_or(())?;
        if !(1..=80).contains(&suffix.len())
            || !suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
        {
            return Err(());
        }
        let text = match field("text") {
            Some(value @ (Json::String(_) | Json::String16(_))) => value.clone(),
            _ => return Err(()),
        };
        let units = match &text {
            Json::String(value) => value.encode_utf16().count(),
            Json::String16(value) => value.len(),
            _ => return Err(()),
        };
        if units > MAX_TEXT_UNITS {
            return Err(());
        }
        let created_at = match field("createdAt") {
            Some(Json::Number(value)) => *value,
            _ => return Err(()),
        };
        if !created_at.is_finite()
            || created_at.fract() != 0.0
            || created_at < 0.0
            || created_at > MAX_SAFE_INTEGER
        {
            return Err(());
        }
        out.push(Memory {
            id: id.clone(),
            text,
            created_at: created_at as u64,
        });
    }
    Ok(out)
}

fn body(value: &ordered_json::Json) -> StoreResult<String> {
    let mut memories = records(value)?;
    // Stable sort: equal timestamps keep the store order, as V8's Array.sort does.
    memories.sort_by_key(|memory| std::cmp::Reverse(memory.created_at));
    let rows = memories
        .into_iter()
        .map(|memory| {
            ordered_json::Json::Object(vec![
                ("id".to_owned(), ordered_json::Json::String(memory.id)),
                ("text".to_owned(), memory.text),
                (
                    "createdAt".to_owned(),
                    ordered_json::Json::Number(memory.created_at as f64),
                ),
            ])
        })
        .collect();
    let root = ordered_json::Json::Object(vec![(
        "memories".to_owned(),
        ordered_json::Json::Array(rows),
    )]);
    Ok(ordered_json::to_string(&root))
}

fn memory_path(home: &str) -> StoreResult<PathBuf> {
    let raw = match env::var("OS_MEMORY_STORE") {
        Ok(value) if !value.is_empty() => value,
        Ok(_) | Err(env::VarError::NotPresent) => PathBuf::from(home)
            .join(".mso")
            .join("memory.json")
            .to_string_lossy()
            .into_owned(),
        Err(_) => return Err(()),
    };
    let expanded = security_store::expand_owner_store_path(&raw, home)?;
    if !std::path::Path::new(&expanded).is_absolute() {
        return Err(());
    }
    Ok(PathBuf::from(expanded))
}

fn read_store(home: &str) -> StoreResult<String> {
    use nix::{
        errno::Errno,
        fcntl::{openat, OFlag},
        sys::stat::Mode,
        unistd::Uid,
    };
    let path = memory_path(home)?;
    let pinned = security_store::pin_security_store_path(&path, home)?;
    let flags = OFlag::O_RDONLY | OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK | OFlag::O_CLOEXEC;
    let file = match openat(
        &pinned.directory,
        pinned.file_name.as_str(),
        flags,
        Mode::empty(),
    ) {
        Ok(fd) => File::from(fd),
        Err(Errno::ENOENT) => return body(&ordered_json::Json::Array(Vec::new())),
        Err(_) => return Err(()),
    };
    let stat = file.metadata().map_err(|_| ())?;
    if !stat.is_file()
        || stat.uid() != Uid::current().as_raw()
        || stat.nlink() != 1
        || stat.mode() & 0o077 != 0
        || stat.len() > MAX_BYTES
    {
        return Err(());
    }
    let mut bytes = vec![0u8; stat.len() as usize];
    let mut offset = 0usize;
    while offset < bytes.len() {
        let read = file
            .read_at(&mut bytes[offset..], offset as u64)
            .map_err(|_| ())?;
        if read == 0 {
            return Err(());
        }
        offset += read;
    }
    let after = file.metadata().map_err(|_| ())?;
    if after.len() != stat.len()
        || after.mtime() != stat.mtime()
        || after.mtime_nsec() != stat.mtime_nsec()
    {
        return Err(());
    }
    let parsed = ordered_json::parse_js(&bytes).map_err(|_| ())?;
    body(&parsed)
}

fn json_response(status: StatusCode, body: String) -> Response {
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, "application/json")
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn unauthorized() -> Response {
    json_response(
        StatusCode::UNAUTHORIZED,
        r#"{"error":"Unauthorized"}"#.into(),
    )
}

fn internal_error() -> Response {
    json_response(
        StatusCode::INTERNAL_SERVER_ERROR,
        r#"{"error":"Internal Server Error"}"#.into(),
    )
}

enum Outcome {
    Reply(Response),
    Fallback,
}

fn native(sessions: &SessionSource, host: Option<&str>, cookie: Option<&str>) -> Outcome {
    if env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
        return Outcome::Reply(unauthorized());
    }
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return Outcome::Fallback;
    };
    let now = now.as_millis() as f64;
    let role = match mso_session::lookup(sessions, host, cookie, now) {
        SessionLookup::AskBun(_) => return Outcome::Fallback,
        SessionLookup::Anonymous => return Outcome::Reply(unauthorized()),
        SessionLookup::SignedIn { role, .. } => role,
    };
    if role != Role::Owner {
        return Outcome::Reply(unauthorized());
    }
    let Some(home) = crate::config::owner_home() else {
        return Outcome::Fallback;
    };
    match read_store(&home) {
        Ok(body) => Outcome::Reply(json_response(StatusCode::OK, body)),
        Err(()) => Outcome::Reply(internal_error()),
    }
}

fn fallback_target(uri: &Uri) -> String {
    let canonical = if uri.path() == format!("{MEMORY}/") {
        MEMORY
    } else {
        uri.path()
    };
    match uri.query() {
        Some(query) => format!("{canonical}?{query}"),
        None => canonical.to_owned(),
    }
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if let Err(response) = discovery::settings_edge(&method, &uri, &headers, MARKER) {
        return response;
    }
    if !matches!(method, Method::GET | Method::HEAD) {
        let mut rejected = crate::devices::rejected(method.clone(), headers.clone());
        if matches!(method, Method::POST | Method::DELETE)
            && rejected.status() != StatusCode::FORBIDDEN
        {
            return routes::not_ported(uri).await.into_response();
        }
        if rejected.status() == StatusCode::METHOD_NOT_ALLOWED {
            rejected.headers_mut().insert(
                header::ALLOW,
                HeaderValue::from_static("GET, HEAD, POST, DELETE"),
            );
        }
        return discovery::secured(MARKER, rejected);
    }
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let cookie = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let result =
        tokio::task::spawn_blocking(move || native(&sessions, host.as_deref(), cookie.as_deref()))
            .await;
    match result {
        Ok(Outcome::Reply(response)) => discovery::secured(MARKER, response),
        Ok(Outcome::Fallback) | Err(_) => {
            let mut fallback =
                crate::auth_me::answer(bun, Method::GET, fallback_target(&uri), headers, |_, _| {
                    None
                })
                .await;
            if fallback.status() == StatusCode::BAD_GATEWAY {
                return fallback;
            }
            crate::baseline_security(&mut fallback);
            fallback
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ordered_json::Json;

    fn parsed(raw: &str) -> Json {
        ordered_json::parse_js(raw.as_bytes()).unwrap()
    }

    #[test]
    fn projects_sorts_and_keeps_stable_ties() {
        let value = parsed(
            r#"[{"id":"mem_a","text":"example","createdAt":7.0,"secret":"drop"},{"id":"mem_z","text":"\ud800left","createdAt":7},{"id":"mem_c","text":"\ud83e\uddea","createdAt":-0},{"id":"mem_d","text":"x","createdAt":9007199254740991}]"#,
        );
        assert_eq!(
            body(&value).unwrap(),
            r#"{"memories":[{"id":"mem_d","text":"x","createdAt":9007199254740991},{"id":"mem_a","text":"example","createdAt":7},{"id":"mem_z","text":"\ud800left","createdAt":7},{"id":"mem_c","text":"🧪","createdAt":0}]}"#
        );
    }

    #[test]
    fn duplicate_keys_keep_the_last_value_and_first_position() {
        let value = parsed(r#"[{"id":"mem_a","text":"first","text":"last","createdAt":7}]"#);
        assert_eq!(
            body(&value).unwrap(),
            r#"{"memories":[{"id":"mem_a","text":"last","createdAt":7}]}"#
        );
    }

    #[test]
    fn rejects_every_invalid_record_and_collection_shape() {
        let good = r#"{"id":"mem_a","text":"ok","createdAt":7}"#;
        let valid = format!("[{good}]");
        assert!(body(&parsed(&valid)).is_ok());
        let many = format!("[{}]", vec![good; 1000].join(","));
        assert!(body(&parsed(&many)).is_ok());
        let too_many = format!("[{}]", vec![good; 1001].join(","));
        assert!(body(&parsed(&too_many)).is_err());
        for bad in [
            "{}",
            "null",
            "\"x\"",
            "[null]",
            "[[]]",
            r#"[{"id":"mem_","text":"ok","createdAt":1}]"#,
            r#"[{"id":"mem_a/","text":"ok","createdAt":1}]"#,
            &format!(
                r#"[{{"id":"mem_{}","text":"ok","createdAt":1}}]"#,
                "a".repeat(81)
            ),
            r#"[{"id":"mem_a","text":1,"createdAt":1}]"#,
            &format!(
                r#"[{{"id":"mem_a","text":"{}","createdAt":1}}]"#,
                "a".repeat(501)
            ),
            &format!(
                r#"[{{"id":"mem_a","text":"{}","createdAt":1}}]"#,
                "🧪".repeat(251)
            ),
            r#"[{"id":"mem_a","text":"ok","createdAt":-1}]"#,
            r#"[{"id":"mem_a","text":"ok","createdAt":0.5}]"#,
            r#"[{"id":"mem_a","text":"ok","createdAt":9007199254740992}]"#,
            r#"[{"id":"mem_a","text":"ok","createdAt":"1"}]"#,
            r#"[{"id":"mem_a","text":"ok"}]"#,
        ] {
            assert!(body(&parsed(bad)).is_err(), "{bad}");
        }
    }

    #[test]
    fn accepts_maximum_text_units_with_lone_surrogates() {
        let text = r"\ud800".repeat(500);
        let raw = format!(r#"[{{"id":"mem_a","text":"{text}","createdAt":1}}]"#);
        let output = body(&parsed(&raw)).unwrap();
        assert!(output.contains(&format!(r#""text":"{text}""#)));
        let too_long = r"\ud800".repeat(501);
        let raw = format!(r#"[{{"id":"mem_a","text":"{too_long}","createdAt":1}}]"#);
        assert!(body(&parsed(&raw)).is_err());
    }
}
