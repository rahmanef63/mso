//! Owner-only `GET /api/v1/channels`. Reads the same two private stores as
//! `lib/channels/store.ts` and `lib/channels/service.ts` without writing.
use crate::integrations;
use crate::jsjson::{self, safe_integer, utf16_len, J};
use crate::{discovery, routes, sys::BunOrigin};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::SessionSource;
use std::collections::HashSet;
use std::env;
use std::fs::OpenOptions;
use std::io::Read;
use std::path::PathBuf;
use std::sync::Arc;

const MAX_STORE: u64 = 1024 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
enum Failure {
    Channel(&'static str),
    Owner,
    Generic,
}

type ChResult<T> = Result<T, Failure>;

fn path(home: &str) -> ChResult<PathBuf> {
    let raw = match env::var("OS_CHANNEL_STORE") {
        Ok(value) => value,
        Err(env::VarError::NotPresent) => format!("{home}/.mso/private/channels.json"),
        Err(_) => return Err(Failure::Generic),
    };
    let expanded = integrations::expand_store_path(&raw, home).map_err(|_| Failure::Generic)?;
    Ok(PathBuf::from(expanded))
}

fn empty_state() -> J {
    J::obj(vec![
        ("version", J::num(1.0)),
        ("revision", J::num(0.0)),
        ("channels", J::Arr(Vec::new())),
    ])
}

fn read_state(home: &str) -> ChResult<J> {
    let path = path(home)?;
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    let file = match options.open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(empty_state()),
        Err(_) => return Err(Failure::Generic),
    };
    let metadata = file.metadata().map_err(|_| Failure::Generic)?;
    let uid_ok = {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            metadata.uid() == nix::unistd::Uid::current().as_raw()
        }
        #[cfg(not(unix))]
        {
            true
        }
    };
    let mode_ok = {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            metadata.mode() & 0o077 == 0
        }
        #[cfg(not(unix))]
        {
            true
        }
    };
    if !metadata.is_file()
        || metadata.len() < 1
        || metadata.len() > MAX_STORE
        || !mode_ok
        || !uid_ok
    {
        return Err(Failure::Channel("unsafe_channel_store"));
    }
    let mut bytes = Vec::new();
    file.take(MAX_STORE + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::Generic)?;
    if bytes.len() as u64 > MAX_STORE {
        return Err(Failure::Channel("unsafe_channel_store"));
    }
    let text = String::from_utf8_lossy(&bytes);
    let value = jsjson::parse(text.as_bytes()).map_err(|_| Failure::Generic)?;
    validate_state(&value)
}

fn has_secret_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    [
        "token",
        "secret",
        "password",
        "passphrase",
        "authorization",
        "cookie",
    ]
    .iter()
    .any(|needle| lower.contains(needle))
}

fn metadata_secret_key(key: &str) -> bool {
    let lower = key.to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "value"
            | "values"
            | "secret"
            | "secrets"
            | "secretvalue"
            | "password"
            | "passphrase"
            | "token"
            | "deploykey"
            | "teamtoken"
            | "personaltoken"
            | "environmentvalue"
            | "apikey"
            | "apitoken"
            | "accesstoken"
            | "refreshtoken"
            | "authorization"
            | "headers"
            | "clientsecret"
            | "client_secret"
            | "access_token"
            | "refresh_token"
            | "id_token"
            | "codeverifier"
            | "code_verifier"
            | "googleoauth"
            | "googlepending"
            | "mcpoauth"
            | "mcppending"
            | "__proto__"
            | "constructor"
            | "prototype"
    )
}

fn assert_no_secrets(value: &J, depth: usize) -> Result<(), &'static str> {
    if depth > 12 {
        return Err("channel_config_too_deep");
    }
    match value {
        J::Arr(items) => {
            for item in items {
                assert_no_secrets(item, depth + 1)?;
            }
        }
        J::Obj(entries) => {
            for (key, child) in entries {
                if has_secret_key(key) {
                    return Err("secret_input_forbidden");
                }
                assert_no_secrets(child, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn metadata_only(value: &J, depth: usize) -> Result<(), &'static str> {
    if depth > 12 {
        // metadataOnly throws metadata_too_deep, which parseChannelPatch maps to
        // secret_input_forbidden.
        return Err("secret_input_forbidden");
    }
    match value {
        J::Arr(items) => {
            for item in items {
                metadata_only(item, depth + 1)?;
            }
        }
        J::Obj(entries) => {
            for (key, child) in entries {
                if metadata_secret_key(key) {
                    return Err("secret_input_forbidden");
                }
                metadata_only(child, depth + 1)?;
            }
        }
        _ => {}
    }
    Ok(())
}

fn clean(value: Option<&J>, label: &str, max: usize) -> Result<String, &'static str> {
    let code = match label {
        "name" => "invalid_name",
        "target" => "invalid_target",
        "workflow" => "invalid_workflow",
        "agent_group" => "invalid_agent_group",
        _ => "invalid_channel_data",
    };
    let Some(J::Str(text)) = value else {
        return Err(code);
    };
    let trimmed = jsjson::js_trim(text);
    if trimmed.is_empty()
        || utf16_len(text) > max
        || text.chars().any(|ch| ch <= '\u{1f}' || ch == '\u{7f}')
    {
        return Err(code);
    }
    Ok(trimmed.to_owned())
}

fn valid_telegram_target(target: &str) -> bool {
    if let Some(rest) = target.strip_prefix('@') {
        let bytes = rest.as_bytes();
        return bytes.len() >= 5
            && bytes.len() <= 32
            && bytes[0].is_ascii_alphabetic()
            && bytes[1..]
                .iter()
                .all(|b| b.is_ascii_alphanumeric() || *b == b'_');
    }
    let digits = target.strip_prefix('-').unwrap_or(target);
    !digits.is_empty() && digits.len() <= 20 && digits.bytes().all(|b| b.is_ascii_digit())
}

fn valid_discord_target(target: &str) -> bool {
    (15..=22).contains(&target.len()) && target.bytes().all(|b| b.is_ascii_digit())
}

fn valid_provider(value: Option<&J>) -> Option<&'static str> {
    match value.and_then(J::as_str) {
        Some("telegram") => Some("telegram"),
        Some("discord") => Some("discord"),
        _ => None,
    }
}

fn parse_patch(raw: &J) -> Result<J, ParseError> {
    assert_no_secrets(raw, 0).map_err(ParseError::Channel)?;
    metadata_only(raw, 0).map_err(ParseError::Channel)?;
    let provider =
        valid_provider(raw.get("provider")).ok_or(ParseError::Channel("invalid_provider"))?;
    let credential = match raw.get("credential") {
        Some(value @ J::Obj(_)) => value,
        _ => return Err(ParseError::Channel("credential_required")),
    };
    let user = integrations::identity(credential.get("user"), "user")
        .map_err(|_| ParseError::Integration)?;
    let connection = integrations::identity(credential.get("connection"), "connection")
        .map_err(|_| ParseError::Integration)?;
    let name = clean(raw.get("name"), "name", 120).map_err(ParseError::Channel)?;
    let enabled = match raw.get("enabled") {
        None => true,
        Some(J::Bool(value)) => *value,
        Some(_) => return Err(ParseError::Channel("invalid_enabled")),
    };
    let mut default_target = None;
    match raw.get("defaultTarget") {
        None | Some(J::Null) => {}
        Some(J::Str(text)) if text.is_empty() => {}
        Some(value) => {
            let target = clean(Some(value), "target", 128).map_err(ParseError::Channel)?;
            let valid = if provider == "telegram" {
                valid_telegram_target(&target)
            } else {
                valid_discord_target(&target)
            };
            if !valid {
                return Err(ParseError::Channel(if provider == "telegram" {
                    "invalid_telegram_target"
                } else {
                    "invalid_discord_target"
                }));
            }
            default_target = Some(target);
        }
    }
    let mut workflow = None;
    match raw.get("workflowId") {
        None | Some(J::Null) => {}
        Some(J::Str(text)) if text.is_empty() => {}
        Some(value) => {
            let id = clean(Some(value), "workflow", 96).map_err(ParseError::Channel)?;
            let bytes = id.as_bytes();
            if bytes.is_empty()
                || !bytes[0].is_ascii_alphanumeric()
                || !bytes[1..]
                    .iter()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
            {
                return Err(ParseError::Channel("invalid_workflow"));
            }
            workflow = Some(id);
        }
    }
    let mut agent_group = None;
    match raw.get("agentGroupId") {
        None | Some(J::Null) => {}
        Some(J::Str(text)) if text.is_empty() => {}
        Some(value) => {
            let id = clean(Some(value), "agent_group", 36).map_err(ParseError::Channel)?;
            if !valid_channel_id_like(&id) {
                return Err(ParseError::Channel("invalid_agent_group"));
            }
            agent_group = Some(id);
        }
    }
    let mut entries = vec![
        ("name".to_owned(), J::str(name)),
        ("provider".to_owned(), J::str(provider)),
        (
            "credential".to_owned(),
            J::obj(vec![
                ("user", J::str(user)),
                ("connection", J::str(connection)),
            ]),
        ),
        ("enabled".to_owned(), J::Bool(enabled)),
    ];
    if let Some(target) = default_target {
        entries.push(("defaultTarget".to_owned(), J::str(target)));
    }
    if let Some(workflow) = workflow {
        entries.push(("workflowId".to_owned(), J::str(workflow)));
    }
    if let Some(group) = agent_group {
        entries.push(("agentGroupId".to_owned(), J::str(group)));
    }
    Ok(J::Obj(entries))
}

enum ParseError {
    Channel(&'static str),
    Integration,
}

fn valid_channel_id_like(value: &str) -> bool {
    value.len() == 36 && value.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

fn valid_binding(value: &J) -> ChResult<()> {
    if matches!(value, J::Null) {
        return Err(Failure::Generic);
    }
    let valid = |property: &str, check: fn(&str) -> bool| {
        value.get(property).and_then(J::as_str).is_some_and(check)
    };
    let owner = |text: &str| {
        text.len() == 64 && text.bytes().all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9'))
    };
    let node = |text: &str| {
        (1..=96).contains(&text.len())
            && text
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b':' | b'-'))
    };
    if !valid("owner", owner) || !valid("nodeId", node) || !valid("revision", owner) {
        return Err(Failure::Channel("invalid_workflow_binding"));
    }
    Ok(())
}

fn validate_state(value: &J) -> ChResult<J> {
    if !matches!(value, J::Obj(_)) {
        return Err(Failure::Channel("invalid_channel_store"));
    }
    let version_ok = value.get("version").and_then(J::as_f64) == Some(1.0);
    let revision = value.get("revision").and_then(J::as_f64);
    let revision_ok = revision.is_some_and(|number| safe_integer(number) && number >= 0.0);
    let Some(J::Arr(channels)) = value.get("channels") else {
        return Err(Failure::Channel("invalid_channel_store"));
    };
    if !version_ok || !revision_ok {
        return Err(Failure::Channel("invalid_channel_store"));
    }
    let mut ids: HashSet<String> = HashSet::new();
    let mut records = Vec::new();
    for raw in channels {
        if !matches!(raw, J::Obj(_)) {
            return Err(Failure::Channel("invalid_channel_store"));
        }
        let id = match raw.get("id") {
            Some(J::Str(id)) if valid_channel_id_like(id) => id.clone(),
            _ => return Err(Failure::Channel("invalid_channel_store")),
        };
        if !ids.insert(id.clone()) {
            return Err(Failure::Channel("invalid_channel_store"));
        }
        let parsed = match parse_patch(raw) {
            Ok(parsed) => parsed,
            Err(ParseError::Channel(code)) => return Err(Failure::Channel(code)),
            Err(ParseError::Integration) => return Err(Failure::Generic),
        };
        let (Some(created_at), Some(updated_at)) = (raw.get("createdAt"), raw.get("updatedAt"))
        else {
            return Err(Failure::Channel("invalid_channel_store"));
        };
        if !matches!(created_at, J::Str(_)) || !matches!(updated_at, J::Str(_)) {
            return Err(Failure::Channel("invalid_channel_store"));
        }
        let mut entries = vec![("id".to_owned(), J::str(id))];
        if let Some(parsed) = parsed.as_obj() {
            entries.extend(parsed.iter().cloned());
        }
        if let Some(binding) = raw.get("workflowBinding").filter(|value| value.truthy()) {
            valid_binding(binding)?;
            entries.push(("workflowBinding".to_owned(), binding.clone()));
        }
        entries.push(("createdAt".to_owned(), created_at.clone()));
        entries.push(("updatedAt".to_owned(), updated_at.clone()));
        if let Some(last_check) = raw.get("lastCheck").filter(|value| value.truthy()) {
            entries.push(("lastCheck".to_owned(), last_check.clone()));
        }
        if let Some(last_activity) = raw.get("lastActivityAt").filter(|value| value.truthy()) {
            entries.push(("lastActivityAt".to_owned(), last_activity.clone()));
        }
        records.push(J::Obj(entries));
    }
    Ok(J::obj(vec![
        ("version", J::num(1.0)),
        ("revision", J::num(revision.unwrap_or(0.0))),
        ("channels", J::Arr(records)),
    ]))
}

fn provider_capabilities(provider: &str) -> J {
    if provider == "telegram" {
        J::obj(vec![
            ("id", J::str("telegram")),
            ("title", J::str("Telegram")),
            ("inbound", J::str("webhook")),
            ("sendText", J::Bool(true)),
            ("inboundEvents", J::Bool(true)),
            ("notes", J::str("Bot API send + verified webhook updates.")),
        ])
    } else {
        J::obj(vec![
            ("id", J::str("discord")),
            ("title", J::str("Discord")),
            ("inbound", J::str("interactions")),
            ("sendText", J::Bool(true)),
            ("inboundEvents", J::Bool(true)),
            (
                "notes",
                J::str("REST send + signed Interactions endpoint. Gateway message ingestion is not enabled."),
            ),
        ])
    }
}

fn providers() -> J {
    J::Arr(vec![
        provider_capabilities("telegram"),
        provider_capabilities("discord"),
    ])
}

fn snapshot(home: &str) -> ChResult<J> {
    let state = read_state(home)?;
    // Root integration snapshot only supplies the profile list here.
    let root = integrations::read_state(home).map_err(|_| Failure::Generic)?;
    let profiles = integrations::profiles(&root).map_err(|_| Failure::Generic)?;
    let mut credentials = Vec::new();
    for profile in &profiles {
        let fresh = integrations::read_state(home).map_err(|_| Failure::Generic)?;
        let rows =
            integrations::summaries_for_user(&fresh, &profile.id).map_err(|_| Failure::Generic)?;
        for row in rows {
            if row.get_str("source") != Some("direct") {
                continue;
            }
            let provider = row.get_str("provider").unwrap_or_default();
            if provider != "telegram" && provider != "discord" {
                continue;
            }
            let mut entries: Vec<(String, J)> = Vec::new();
            if let Some(label) = &profile.label {
                entries.push(("userLabel".to_owned(), label.clone()));
            }
            if let Some(row_entries) = row.as_obj() {
                entries.extend(row_entries.iter().cloned());
            }
            credentials.push(J::Obj(entries));
        }
    }

    let channels = match state.get("channels") {
        Some(J::Arr(rows)) => rows.clone(),
        _ => return Err(Failure::Channel("invalid_channel_store")),
    };
    let mut mapped = Vec::new();
    for row in channels {
        let provider = row.get_str("provider").unwrap_or_default().to_owned();
        let credential = row.get("credential");
        let user = credential
            .and_then(|value| value.get("user"))
            .and_then(J::as_str)
            .unwrap_or_default()
            .to_owned();
        let connection_id = credential
            .and_then(|value| value.get("connection"))
            .and_then(J::as_str)
            .unwrap_or_default()
            .to_owned();
        let connection = match integrations::read_state(home) {
            Ok(fresh) => {
                match integrations::resolve_integration(&fresh, &provider, &user, &connection_id) {
                    Ok(value) => value,
                    Err(integrations::Error::Api { code, .. }) => {
                        J::obj(vec![("state", J::str("missing")), ("error", J::str(code))])
                    }
                    Err(integrations::Error::Unexpected) => J::obj(vec![
                        ("state", J::str("missing")),
                        ("error", J::str("connection_unavailable")),
                    ]),
                }
            }
            Err(integrations::Error::Api { code, .. }) => {
                J::obj(vec![("state", J::str("missing")), ("error", J::str(code))])
            }
            Err(integrations::Error::Unexpected) => J::obj(vec![
                ("state", J::str("missing")),
                ("error", J::str("connection_unavailable")),
            ]),
        };
        let mut entries = row
            .as_obj()
            .map(|entries| entries.to_vec())
            .unwrap_or_default();
        entries.push(("capabilities".to_owned(), provider_capabilities(&provider)));
        entries.push(("connection".to_owned(), connection));
        mapped.push(J::Obj(entries));
    }

    let version = state.get("version").cloned().unwrap_or_else(|| J::num(1.0));
    let revision = state
        .get("revision")
        .cloned()
        .unwrap_or_else(|| J::num(0.0));
    Ok(J::obj(vec![
        ("version", version),
        ("revision", revision),
        ("channels", J::Arr(mapped)),
        ("providers", providers()),
        ("credentials", J::Arr(credentials)),
    ]))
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

fn failure(error: Failure) -> Response {
    let code = match error {
        Failure::Channel(code) => code,
        Failure::Owner => "owner_required",
        Failure::Generic => "channel_operation_failed",
    };
    json(
        StatusCode::BAD_REQUEST,
        &J::obj(vec![("error", J::str(code))]),
    )
}

pub(crate) async fn read(
    State((sessions, _)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    const MARKER: &str = "channels";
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
    let decision = tokio::task::spawn_blocking(move || -> Option<Result<J, Failure>> {
        let allowed = crate::devices::owner(&sessions, headers)?;
        if !allowed {
            return Some(Err(Failure::Owner));
        }
        let home = crate::config::owner_home()?;
        Some(snapshot(&home))
    })
    .await;
    let Ok(decision) = decision else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let Some(result) = decision else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let response = match result {
        Ok(value) => json(StatusCode::OK, &value),
        Err(Failure::Owner) => json(
            StatusCode::FORBIDDEN,
            &J::obj(vec![("error", J::str("owner_required"))]),
        ),
        Err(other) => failure(other),
    };
    discovery::secured(MARKER, response)
}
