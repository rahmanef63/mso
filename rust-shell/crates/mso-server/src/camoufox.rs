//! `GET /api/v1/camoufox/session`: operator/owner viewer ticket and optional
//! VNC password projection. Other Camoufox routes stay with Bun.
use crate::{auth_me::answer, discovery, jsjson, ordered_json, sys::BunOrigin};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use mso_session::{Role, SessionProofCheck, SessionSource};
use mso_shell_core::ownership::CAMOUFOX_SESSION;
use reqwest::Url;
use ring::hmac;
use std::{
    env, fs,
    path::PathBuf,
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

const MARKER: &str = "camoufox_session";
const VIEWER_PATH_PREFIX: &str = "/_mso-camoufox";
const TICKET_TTL_MS: f64 = 60_000.0;
const MIN_SECRET_UNITS: usize = 32;
const TICKET_SECRET_PREFIX: &str = "camoufox-viewer-ticket:";
const VIEWER_COOKIE_SCOPE: &str = "camoufox-viewer";
const VIEWER_COOKIE_EPOCH: &str = "camoufox-viewer-v1";
const TEMPLATE_TOKEN: &str = "{id}";
const VIEWER_LABEL: &str = "camoufox";

// ---- Viewer origin (lib/camoufox/origin.ts) -----------------------------------

fn normalize_host(value: &str) -> String {
    value.strip_suffix('.').unwrap_or(value).to_lowercase()
}

fn split_origin_enabled(template: &str) -> bool {
    template.contains(TEMPLATE_TOKEN)
}

fn template_parent(template: &str) -> Option<String> {
    if !split_origin_enabled(template) {
        return None;
    }
    let tail = &template[template.find(TEMPLATE_TOKEN)? + TEMPLATE_TOKEN.len()..];
    let parent = tail.trim_start_matches(['.', '-']).to_lowercase();
    parent.contains('.').then_some(parent)
}

fn cockpit_origin(public_origin: &str, template: &str) -> Option<String> {
    let explicit = jsjson::js_trim(public_origin);
    if !explicit.is_empty() {
        if let Ok(url) = Url::parse(explicit) {
            return Some(url.origin().ascii_serialization());
        }
    }
    template_parent(template).map(|parent| format!("https://{parent}"))
}

fn cockpit_host(public_origin: &str, template: &str) -> Option<String> {
    let origin = cockpit_origin(public_origin, template)?;
    let url = Url::parse(&origin).ok()?;
    Some(normalize_host(url.host_str()?))
}

/// `configuredSessionCookieScope()` is always `"host"`, so there is no cookie
/// domain to stay outside of; the cockpit host is the only exclusion.
fn viewer_host_is_isolated(host: &str, public_origin: &str, template: &str) -> bool {
    let host = normalize_host(host);
    let cockpit = cockpit_host(public_origin, template);
    cockpit.as_deref() != Some(host.as_str())
}

fn configured_viewer_origin(
    public_origin: &str,
    template: &str,
    viewer_origin: &str,
) -> Option<Url> {
    let raw = jsjson::js_trim(viewer_origin);
    if raw.is_empty() {
        return None;
    }
    let url = Url::parse(raw).ok()?;
    if url.scheme() != "https"
        || !url.username().is_empty()
        || url.password().is_some_and(|password| !password.is_empty())
        || url.port().is_some()
        || url.path() != "/"
        || url.query().is_some_and(|query| !query.is_empty())
        || url.fragment().is_some_and(|fragment| !fragment.is_empty())
    {
        return None;
    }
    let hostname = url.host_str()?;
    if !viewer_host_is_isolated(hostname, public_origin, template) {
        return None;
    }
    Some(url)
}

fn app_namespace_host(label: &str, template: &str) -> Option<String> {
    let bytes = label.as_bytes();
    let alnum = |byte: u8| byte.is_ascii_lowercase() || byte.is_ascii_digit();
    let label_ok = !bytes.is_empty()
        && bytes.len() <= 63
        && alnum(bytes[0])
        && alnum(bytes[bytes.len() - 1])
        && bytes.iter().all(|byte| alnum(*byte) || *byte == b'-');
    if !(split_origin_enabled(template) && label_ok) {
        return None;
    }
    Some(template.replacen(TEMPLATE_TOKEN, label, 1).to_lowercase())
}

fn derived_sibling_host(public_origin: &str, template: &str) -> Option<String> {
    if let Some(cockpit) = cockpit_host(public_origin, template) {
        let labels: Vec<&str> = cockpit.split('.').collect();
        if labels.len() >= 3 {
            let candidate = format!("{VIEWER_LABEL}.{}", labels[1..].join("."));
            if viewer_host_is_isolated(&candidate, public_origin, template) {
                return Some(candidate);
            }
        }
    }
    let namespaced = app_namespace_host(VIEWER_LABEL, template)?;
    viewer_host_is_isolated(&namespaced, public_origin, template).then_some(namespaced)
}

fn template_of(value: Option<&str>) -> String {
    value.map(jsjson::js_trim).unwrap_or("").to_owned()
}

pub(crate) fn viewer_origin_with(
    public_origin: Option<&str>,
    template: Option<&str>,
    viewer_origin: Option<&str>,
) -> Option<String> {
    let public_origin = public_origin.map(jsjson::js_trim).unwrap_or("");
    let template = template_of(template);
    let viewer_origin = viewer_origin.map(jsjson::js_trim).unwrap_or("");
    if let Some(url) = configured_viewer_origin(public_origin, &template, viewer_origin) {
        return Some(url.origin().ascii_serialization());
    }
    derived_sibling_host(public_origin, &template).map(|host| format!("https://{host}"))
}

pub(crate) fn viewer_host_with(
    public_origin: Option<&str>,
    template: Option<&str>,
    viewer_origin: Option<&str>,
) -> Option<String> {
    let public_origin = public_origin.map(jsjson::js_trim).unwrap_or("");
    let template = template_of(template);
    let viewer_origin = viewer_origin.map(jsjson::js_trim).unwrap_or("");
    if let Some(url) = configured_viewer_origin(public_origin, &template, viewer_origin) {
        return url.host_str().map(str::to_lowercase);
    }
    derived_sibling_host(public_origin, &template)
}

fn viewer_origin_from_env() -> Option<String> {
    let public_origin = env::var("OS_PUBLIC_ORIGIN").ok();
    let template = env::var("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE").ok();
    let viewer_origin = env::var("CAMOUFOX_VIEWER_ORIGIN").ok();
    viewer_origin_with(
        public_origin.as_deref(),
        template.as_deref(),
        viewer_origin.as_deref(),
    )
}

pub(crate) fn viewer_host_from_env() -> Option<String> {
    let public_origin = env::var("OS_PUBLIC_ORIGIN").ok();
    let template = env::var("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE").ok();
    let viewer_origin = env::var("CAMOUFOX_VIEWER_ORIGIN").ok();
    viewer_host_with(
        public_origin.as_deref(),
        template.as_deref(),
        viewer_origin.as_deref(),
    )
}

/// `isCamoufoxViewerHost` for an inbound Host header.
pub(crate) fn is_viewer_host(host: &str) -> bool {
    let Some(expected) = viewer_host_from_env() else {
        return false;
    };
    let bare = host.split(':').next().unwrap_or("");
    normalize_host(bare) == expected
}

// ---- Password and ticket -----------------------------------------------------

fn home_dir() -> Option<PathBuf> {
    if let Some(home) = env::var_os("HOME") {
        if !home.is_empty() {
            return Some(PathBuf::from(home));
        }
    }
    #[cfg(target_os = "linux")]
    {
        use nix::unistd::{Uid, User};
        if let Ok(Some(user)) = User::from_uid(Uid::current()) {
            return Some(user.dir);
        }
    }
    None
}

fn password_path() -> Option<PathBuf> {
    if let Some(value) = env::var_os("CAMOUFOX_VNC_PASSWD_TEXT") {
        return Some(PathBuf::from(value));
    }
    home_dir().map(|home| home.join(".vnc/passwd.txt"))
}

fn password_from_bytes(bytes: &[u8]) -> String {
    let text = String::from_utf8_lossy(bytes);
    jsjson::js_trim(&text).to_owned()
}

fn read_password() -> String {
    let Some(path) = password_path() else {
        return String::new();
    };
    fs::read(path)
        .map(|bytes| password_from_bytes(&bytes))
        .unwrap_or_default()
}

enum TicketFailure {
    Secret,
    Parent,
}

fn issue_ticket(payload_json: &str, secret: &str, now_ms: f64) -> Result<String, TicketFailure> {
    if secret.encode_utf16().count() < MIN_SECRET_UNITS || !now_ms.is_finite() {
        return Err(TicketFailure::Secret);
    }
    let parsed =
        ordered_json::parse_js(payload_json.as_bytes()).map_err(|_| TicketFailure::Parent)?;
    let fields = parsed.as_object().ok_or(TicketFailure::Parent)?;
    let field = |name: &str| {
        fields
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value)
    };
    let number = |name: &str| match field(name) {
        Some(ordered_json::Json::Number(value)) if value.is_finite() => Ok(*value),
        _ => Err(TicketFailure::Parent),
    };
    let issued_at = number("issued_at")?;
    let expires_at = number("expires_at")?;
    let parent_expiry = match field("parent_expires_at") {
        None | Some(ordered_json::Json::Null) => expires_at,
        Some(ordered_json::Json::Number(value)) if value.is_finite() => *value,
        _ => return Err(TicketFailure::Parent),
    };
    let device_id = match field("device_id") {
        Some(ordered_json::Json::String(value)) => ordered_json::Json::String(value.clone()),
        Some(ordered_json::Json::String16(units)) => ordered_json::Json::String16(units.clone()),
        _ => return Err(TicketFailure::Parent),
    };
    let claims = ordered_json::Json::Object(vec![
        (
            "issued_at".to_owned(),
            ordered_json::Json::Number(issued_at),
        ),
        (
            "expires_at".to_owned(),
            ordered_json::Json::Number(parent_expiry.min(now_ms + TICKET_TTL_MS)),
        ),
        (
            "parent_expires_at".to_owned(),
            ordered_json::Json::Number(parent_expiry),
        ),
        ("device_id".to_owned(), device_id),
        (
            "cookie_scope".to_owned(),
            ordered_json::Json::String(VIEWER_COOKIE_SCOPE.to_owned()),
        ),
        (
            "cookie_epoch".to_owned(),
            ordered_json::Json::String(VIEWER_COOKIE_EPOCH.to_owned()),
        ),
    ]);
    let encoded = URL_SAFE_NO_PAD.encode(ordered_json::to_string(&claims).as_bytes());
    let key = hmac::Key::new(
        hmac::HMAC_SHA256,
        format!("{TICKET_SECRET_PREFIX}{secret}").as_bytes(),
    );
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    Ok(format!("{encoded}.{signature}"))
}

fn query_param(query: Option<&str>, name: &str) -> Option<String> {
    form_urlencoded::parse(query.unwrap_or("").as_bytes())
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}

fn response_body(
    query: Option<&str>,
    viewer_origin: String,
    viewer_ticket: String,
    password: String,
) -> String {
    use ordered_json::Json;
    if query_param(query, "mode").as_deref() == Some("viewer") {
        let value = Json::Object(vec![
            ("hasPassword".to_owned(), Json::Bool(!password.is_empty())),
            ("viewerOrigin".to_owned(), Json::String(viewer_origin)),
            ("viewerTicket".to_owned(), Json::String(viewer_ticket)),
            (
                "viewerPathPrefix".to_owned(),
                Json::String(VIEWER_PATH_PREFIX.to_owned()),
            ),
        ]);
        return ordered_json::to_string(&value);
    }
    let has_password = !password.is_empty();
    let mut entries = vec![(
        "password".to_owned(),
        if has_password {
            Json::String(password)
        } else {
            Json::Null
        },
    )];
    entries.push(("viewerOrigin".to_owned(), Json::String(viewer_origin)));
    entries.push(("viewerTicket".to_owned(), Json::String(viewer_ticket)));
    entries.push((
        "viewerPathPrefix".to_owned(),
        Json::String(VIEWER_PATH_PREFIX.to_owned()),
    ));
    if !has_password {
        entries.push((
            "reason".to_owned(),
            Json::String("no_password_file".to_owned()),
        ));
    }
    ordered_json::to_string(&Json::Object(entries))
}

// ---- Handler -----------------------------------------------------------------

fn json_response(
    status: StatusCode,
    body: String,
    cache_control: Option<&str>,
    content_type: &'static str,
) -> Response {
    let mut builder = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type);
    if let Some(value) = cache_control {
        builder = builder.header(header::CACHE_CONTROL, value);
    }
    builder
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

// Bun's global Response.json in the handler path adds the charset parameter.
fn error_response(status: StatusCode, code: &str) -> Response {
    json_response(
        status,
        format!("{{\"error\":\"{code}\"}}"),
        None,
        "application/json;charset=utf-8",
    )
}

// The router's unhandled-error catch uses MsoResponse.json (no charset).
fn framework_error_response(status: StatusCode, code: &str) -> Response {
    json_response(
        status,
        format!("{{\"error\":\"{code}\"}}"),
        None,
        "application/json",
    )
}

enum Outcome {
    Reply(Response),
    Fallback,
}

enum CookieInput {
    None,
    Ascii(String),
    NonAscii,
}

fn read_cookie_header(headers: &HeaderMap) -> CookieInput {
    let mut joined = String::new();
    let mut saw_any = false;
    for value in headers.get_all(header::COOKIE) {
        let Ok(text) = value.to_str() else {
            return CookieInput::NonAscii;
        };
        if saw_any {
            joined.push_str("; ");
        }
        joined.push_str(text);
        saw_any = true;
    }
    if saw_any {
        CookieInput::Ascii(joined)
    } else {
        CookieInput::None
    }
}

fn native(
    sessions: &SessionSource,
    host: Option<&str>,
    cookie: &CookieInput,
    query: Option<&str>,
) -> Outcome {
    if env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
        return Outcome::Reply(error_response(StatusCode::NOT_FOUND, "unavailable"));
    }
    let cookie = match cookie {
        CookieInput::None => None,
        CookieInput::Ascii(value) => Some(value.as_str()),
        CookieInput::NonAscii => return Outcome::Fallback,
    };
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return Outcome::Fallback;
    };
    let now = now.as_millis() as f64;
    let proof = match mso_session::session_proof(sessions, host, cookie, now, Role::Operator) {
        SessionProofCheck::AskBun(_) => return Outcome::Fallback,
        SessionProofCheck::Denied => {
            return Outcome::Reply(error_response(StatusCode::UNAUTHORIZED, "Unauthorized"))
        }
        SessionProofCheck::Allowed(proof) => proof,
    };
    let Some(viewer_origin) = viewer_origin_from_env() else {
        return Outcome::Reply(error_response(
            StatusCode::SERVICE_UNAVAILABLE,
            "viewer_unconfigured",
        ));
    };
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return Outcome::Fallback;
    };
    let ticket = match issue_ticket(proof.payload_json(), proof.secret(), now.as_millis() as f64) {
        Ok(ticket) => ticket,
        Err(TicketFailure::Secret) => {
            return Outcome::Reply(error_response(
                StatusCode::SERVICE_UNAVAILABLE,
                "viewer_unconfigured",
            ))
        }
        Err(TicketFailure::Parent) => {
            return Outcome::Reply(framework_error_response(
                StatusCode::INTERNAL_SERVER_ERROR,
                "Internal Server Error",
            ))
        }
    };
    let password = read_password();
    let body = response_body(query, viewer_origin, ticket, password);
    Outcome::Reply(json_response(
        StatusCode::OK,
        body,
        Some("no-store"),
        "application/json;charset=utf-8",
    ))
}

fn fallback_target(uri: &Uri) -> String {
    let canonical = if uri.path() == format!("{CAMOUFOX_SESSION}/") {
        CAMOUFOX_SESSION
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
        if rejected.status() == StatusCode::METHOD_NOT_ALLOWED {
            rejected
                .headers_mut()
                .insert(header::ALLOW, HeaderValue::from_static("GET, HEAD"));
        }
        return discovery::secured(MARKER, rejected);
    }
    let host = if headers.get_all(header::HOST).iter().count() == 1 {
        headers
            .get(header::HOST)
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned)
    } else {
        None
    };
    let cookie = read_cookie_header(&headers);
    let query = uri.query().map(str::to_owned);
    let result = tokio::task::spawn_blocking(move || {
        native(&sessions, host.as_deref(), &cookie, query.as_deref())
    })
    .await;
    match result {
        Ok(Outcome::Reply(response)) => discovery::secured(MARKER, response),
        Ok(Outcome::Fallback) | Err(_) => {
            let mut fallback = answer(bun, Method::GET, fallback_target(&uri), headers, |_, _| {
                None
            })
            .await;
            if fallback.status() == StatusCode::BAD_GATEWAY {
                return fallback;
            }
            if fallback.status() == StatusCode::OK {
                fallback
                    .headers_mut()
                    .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
            }
            crate::baseline_security(&mut fallback);
            fallback
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ticket_body(ticket: &str) -> String {
        let (encoded, signature) = ticket.split_once('.').unwrap();
        let secret = "fixture-session-secret-for-camoufox-01";
        let key = hmac::Key::new(
            hmac::HMAC_SHA256,
            format!("{TICKET_SECRET_PREFIX}{secret}").as_bytes(),
        );
        assert_eq!(
            URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes())),
            signature
        );
        String::from_utf8(URL_SAFE_NO_PAD.decode(encoded).unwrap()).unwrap()
    }

    #[test]
    fn viewer_origin_matches_the_isolated_sibling_rules() {
        assert_eq!(
            viewer_origin_with(Some("https://mso.example.com"), None, None).as_deref(),
            Some("https://camoufox.example.com")
        );
        assert_eq!(
            viewer_host_with(Some("https://mso.example.com"), None, None).as_deref(),
            Some("camoufox.example.com")
        );
        assert_eq!(
            viewer_origin_with(
                Some("https://mso.example.com"),
                Some("{id}.mso.example.com"),
                None
            )
            .as_deref(),
            Some("https://camoufox.example.com")
        );
        assert_eq!(
            viewer_origin_with(
                Some("https://localhost"),
                Some("{id}.mso.example.com"),
                None
            )
            .as_deref(),
            Some("https://camoufox.mso.example.com")
        );
        assert_eq!(
            viewer_origin_with(Some("https://mso.operator.test"), None, None).as_deref(),
            Some("https://camoufox.operator.test")
        );
        assert_eq!(
            viewer_origin_with(Some("https://MSO.Operator.Test."), None, None).as_deref(),
            Some("https://camoufox.operator.test")
        );
        assert_eq!(
            viewer_origin_with(Some("https://example.com"), None, None),
            None
        );
        assert_eq!(
            viewer_origin_with(
                Some("https://mso.example.com"),
                None,
                Some("https://browser.example.net")
            )
            .as_deref(),
            Some("https://browser.example.net")
        );
        assert_eq!(
            viewer_origin_with(
                Some("https://mso.example.com"),
                None,
                Some("https://CAMOUFOX.Example.COM.")
            )
            .as_deref(),
            Some("https://camoufox.example.com.")
        );
        assert_eq!(
            viewer_host_with(
                Some("https://mso.example.com"),
                None,
                Some("https://CAMOUFOX.Example.COM.")
            )
            .as_deref(),
            Some("camoufox.example.com.")
        );
        assert_eq!(
            viewer_origin_with(
                Some("https://mso.example.com"),
                None,
                Some("https://camoufox.example.com:443")
            )
            .as_deref(),
            Some("https://camoufox.example.com")
        );
        for bad in [
            "http://camoufox.example.com",
            "https://user:pass@camoufox.example.com",
            "https://camoufox.example.com:8443",
            "https://camoufox.example.com/path",
            "https://camoufox.example.com?q=1",
            "https://camoufox.example.com#x",
            "https://mso.example.com",
        ] {
            assert_eq!(
                viewer_origin_with(Some("https://mso.example.com"), None, Some(bad)).as_deref(),
                Some("https://camoufox.example.com"),
                "{bad}"
            );
        }
        assert_eq!(
            viewer_origin_with(Some("https://mso.example.com"), None, Some(" ")).as_deref(),
            Some("https://camoufox.example.com")
        );
        assert_eq!(
            viewer_origin_with(None, Some("mso.example.com"), None),
            None
        );
        assert_eq!(
            viewer_origin_with(None, Some("{id}"), None).as_deref(),
            Some("https://camoufox")
        );
        assert_eq!(
            viewer_origin_with(None, Some("https://{id}.mso.example.com"), None).as_deref(),
            Some("https://camoufox.example.com")
        );
    }

    #[test]
    fn issues_fixed_order_ticket_claims_and_rejects_invalid_parents() {
        let secret = "fixture-session-secret-for-camoufox-01";
        let session = r#"{"issued_at":1000,"expires_at":90000,"device_id":"d","cookie_scope":"host","cookie_epoch":"e","extra":true}"#;
        let ticket = issue_ticket(session, secret, 2000.0).ok().unwrap();
        assert_eq!(
            ticket_body(&ticket),
            r#"{"issued_at":1000,"expires_at":62000,"parent_expires_at":90000,"device_id":"d","cookie_scope":"camoufox-viewer","cookie_epoch":"camoufox-viewer-v1"}"#
        );
        let with_parent = r#"{"issued_at":1000,"expires_at":90000,"parent_expires_at":5000,"device_id":"d","cookie_scope":"host","cookie_epoch":"e"}"#;
        assert_eq!(
            ticket_body(&issue_ticket(with_parent, secret, 2000.0).ok().unwrap()),
            r#"{"issued_at":1000,"expires_at":5000,"parent_expires_at":5000,"device_id":"d","cookie_scope":"camoufox-viewer","cookie_epoch":"camoufox-viewer-v1"}"#
        );
        let null_parent = r#"{"issued_at":1000,"expires_at":90000,"parent_expires_at":null,"device_id":"d","cookie_scope":"host","cookie_epoch":"e"}"#;
        assert_eq!(
            ticket_body(&issue_ticket(null_parent, secret, 2000.0).ok().unwrap()),
            r#"{"issued_at":1000,"expires_at":62000,"parent_expires_at":90000,"device_id":"d","cookie_scope":"camoufox-viewer","cookie_epoch":"camoufox-viewer-v1"}"#
        );
        for parent in [r#""5""#, "false", "{}", "[1]"] {
            let raw = format!(
                r#"{{"issued_at":1000,"expires_at":90000,"parent_expires_at":{parent},"device_id":"d","cookie_scope":"host","cookie_epoch":"e"}}"#
            );
            assert!(matches!(
                issue_ticket(&raw, secret, 2000.0),
                Err(TicketFailure::Parent)
            ));
        }
        assert!(matches!(
            issue_ticket(session, "short", 2000.0),
            Err(TicketFailure::Secret)
        ));
        let wide = r#"{"issued_at":1000,"expires_at":1e21,"device_id":"d","cookie_scope":"host","cookie_epoch":"e"}"#;
        assert_eq!(
            ticket_body(&issue_ticket(wide, secret, 2000.0).ok().unwrap()),
            r#"{"issued_at":1000,"expires_at":62000,"parent_expires_at":1e+21,"device_id":"d","cookie_scope":"camoufox-viewer","cookie_epoch":"camoufox-viewer-v1"}"#
        );
    }

    #[test]
    fn password_projection_uses_utf8_replacement_and_js_trim() {
        assert_eq!(password_from_bytes(b" \xef\xbb\xbfsecret\n"), "secret");
        assert_eq!(password_from_bytes(b"secret\xc2\x85"), "secret\u{85}");
        assert_eq!(password_from_bytes(&[b'a', 0xff, b'b']), "a\u{fffd}b");
        assert_eq!(password_from_bytes(b" \t\n"), "");
    }

    #[test]
    fn response_bodies_keep_the_bun_key_order() {
        let viewer = response_body(
            Some("mode=view%65r&x=1"),
            "https://camoufox.example.com".into(),
            "ticket".into(),
            "pw".into(),
        );
        assert_eq!(
            viewer,
            r#"{"hasPassword":true,"viewerOrigin":"https://camoufox.example.com","viewerTicket":"ticket","viewerPathPrefix":"/_mso-camoufox"}"#
        );
        let missing = response_body(
            Some("mode=viewer"),
            "https://camoufox.example.com".into(),
            "ticket".into(),
            String::new(),
        );
        assert_eq!(
            missing,
            r#"{"hasPassword":false,"viewerOrigin":"https://camoufox.example.com","viewerTicket":"ticket","viewerPathPrefix":"/_mso-camoufox"}"#
        );
        let none = response_body(
            None,
            "https://camoufox.example.com".into(),
            "ticket".into(),
            String::new(),
        );
        assert_eq!(
            none,
            r#"{"password":null,"viewerOrigin":"https://camoufox.example.com","viewerTicket":"ticket","viewerPathPrefix":"/_mso-camoufox","reason":"no_password_file"}"#
        );
        let password = response_body(
            None,
            "https://camoufox.example.com".into(),
            "ticket".into(),
            "pw\n\"x\"".into(),
        );
        assert_eq!(
            password,
            r#"{"password":"pw\n\"x\"","viewerOrigin":"https://camoufox.example.com","viewerTicket":"ticket","viewerPathPrefix":"/_mso-camoufox"}"#
        );
    }
}
