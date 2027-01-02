//! Owner-only `GET /api/v1/agent-profiles`. Reads the owner profile store and the
//! masked provider selection, then rechecks live owner authority before replying.
//! POST, browser grants and profile runs stay with Bun.
use crate::{
    discovery,
    ordered_json::{self, Json},
    routes,
    sys::BunOrigin,
};
use axum::{
    body::Body,
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::{Role, SessionLookup, SessionSource};
use mso_shell_core::ownership::AGENT_PROFILES;
use std::{
    collections::HashSet,
    env,
    fs::{self, File},
    io::Read,
    os::unix::fs::MetadataExt,
    path::{Component, Path, PathBuf},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};

const MARKER: &str = "agent_profiles";
const MAX_BYTES: u64 = 4 * 1024 * 1024;
const DEFAULT_PROVIDER: &str = "anthropic";
const PROFILE_READ_TOOLS: [&str; 9] = [
    "vps_status",
    "fs_list",
    "fs_read",
    "fs_search",
    "fs_usage",
    "projects_list",
    "project_get",
    "project_candidate_search",
    "project_capabilities",
];
const PROFILE_ACTIONS: [&str; 6] = ["create", "edit", "clone", "default", "enable", "disable"];
const STORE_ENV: [&str; 18] = [
    "OS_DEVICE_STORE",
    "OS_MCP_STORE",
    "OS_INFRA_STORE",
    "OS_MEMORY_STORE",
    "OS_MCP_ACTIVITY_LOG",
    "OS_A2A_STORE",
    "OS_A2A_TASK_STORE",
    "OS_A2A_CREDENTIAL_STORE",
    "OS_A2A_INBOUND_TOKEN_STORE",
    "OS_A2A_LOCAL_AUTH_STORE",
    "OS_LOCAL_AGENT_MESSAGE_STORE",
    "OS_LOCAL_AGENT_PRESENCE_STORE",
    "OS_CONFIG_STORE",
    "OS_PREFS_PATH",
    "OS_SKILL_MEMORY_STORE",
    "MSO_SURFACE_APPS_FILE",
    "OS_MANAGED_DOMAINS_STORE",
    "OS_SHELL_APP_DOMAINS_STORE",
];
const DIRECTORY_ENV: [&str; 5] = [
    "OS_TOOL_FORGE_DIR",
    "OS_AGENT_MEMORY_DIR",
    "OS_AGENT_SESSIONS_DIR",
    "OS_PROJECT_AGENT_TASKS_DIR",
    "OS_AGENT_PROFILES_DIR",
];
const PROFILE_TOOLS_JSON: &str = include_str!("agent-profile-tools.json");

#[derive(Debug, Clone, PartialEq, Eq)]
struct Failure {
    code: &'static str,
    status: u16,
}

impl Failure {
    fn agent(code: &'static str, status: u16) -> Self {
        Self { code, status }
    }

    fn unavailable() -> Self {
        Self {
            code: "profile_store_unavailable",
            status: 500,
        }
    }
}

type Result<T> = std::result::Result<T, Failure>;

fn json_response(status: u16, body: String) -> Response {
    Response::builder()
        .status(StatusCode::from_u16(status).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR))
        .header(header::CONTENT_TYPE, "application/json")
        .header(header::CACHE_CONTROL, "private, no-store")
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response())
}

fn error_response(code: &str, status: u16) -> Response {
    json_response(status, format!("{{\"error\":\"{code}\"}}"))
}

fn failure_response(failure: Failure) -> Response {
    error_response(failure.code, failure.status)
}

enum Outcome {
    Reply(Response),
    Fallback,
}

// ---- JavaScript value helpers -------------------------------------------------

fn js_truthy(value: &Json) -> bool {
    match value {
        Json::Null => false,
        Json::Bool(value) => *value,
        Json::Number(value) => *value != 0.0 && !value.is_nan(),
        Json::String(value) => !value.is_empty(),
        Json::String16(value) => !value.is_empty(),
        Json::Array(_) | Json::Object(_) => true,
    }
}

fn text_units(value: &Json) -> Option<Vec<u16>> {
    match value {
        Json::String(text) => Some(text.encode_utf16().collect()),
        Json::String16(units) => Some(units.clone()),
        _ => None,
    }
}

fn is_js_space_unit(unit: u16) -> bool {
    matches!(
        unit,
        0x0009 | 0x000a | 0x000b | 0x000c | 0x000d | 0x0020 | 0x00a0 | 0x1680 | 0x2000
            ..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f | 0x3000 | 0xfeff
    )
}

fn trim_units(units: &[u16]) -> &[u16] {
    let mut start = 0;
    let mut end = units.len();
    while start < end && is_js_space_unit(units[start]) {
        start += 1;
    }
    while end > start && is_js_space_unit(units[end - 1]) {
        end -= 1;
    }
    &units[start..end]
}

fn text_json(units: &[u16]) -> Json {
    Json::from_utf16_units(units.to_vec())
}

fn js_string_eq(left: &Json, right: &Json) -> bool {
    match (text_units(left), text_units(right)) {
        (Some(left), Some(right)) => left == right,
        _ => false,
    }
}

fn same_value_zero(left: &Json, right: &Json) -> bool {
    match (left, right) {
        (Json::Null, Json::Null) => true,
        (Json::Bool(a), Json::Bool(b)) => a == b,
        (Json::Number(a), Json::Number(b)) => a == b || (a.is_nan() && b.is_nan()),
        (Json::String(a), Json::String(b)) => a == b,
        (Json::String16(a), Json::String16(b)) => a == b,
        (Json::String(_) | Json::String16(_), Json::String(_) | Json::String16(_)) => {
            text_units(left) == text_units(right)
        }
        _ => false,
    }
}

fn profile_object(value: &Json) -> Result<&[(String, Json)]> {
    match value {
        Json::Object(entries) => Ok(entries),
        _ => Err(Failure::agent("profile_object_required", 400)),
    }
}

fn profile_fields(entries: &[(String, Json)], allowed: &[&str]) -> Result<()> {
    if entries
        .iter()
        .any(|(key, _)| !allowed.iter().any(|name| name == key))
    {
        return Err(Failure::agent("unsupported_profile_field", 400));
    }
    Ok(())
}

fn field<'a>(entries: &'a [(String, Json)], name: &str) -> Option<&'a Json> {
    entries
        .iter()
        .find(|(key, _)| key == name)
        .map(|(_, value)| value)
}

fn profile_text(
    value: Option<&Json>,
    field: &'static str,
    max: usize,
    empty: bool,
) -> Result<Vec<u16>> {
    let invalid = Failure::agent(
        match field {
            "name" => "invalid_profile_name",
            "avatar" => "invalid_profile_avatar",
            "instructions" => "invalid_profile_instructions",
            "model" => "invalid_profile_model",
            "reason" => "invalid_profile_reason",
            "acp_driver" => "invalid_profile_acp_driver",
            "acp_instance" => "invalid_profile_acp_instance",
            "provider" => "invalid_profile_provider",
            _ => "invalid_profile_text",
        },
        400,
    );
    let Some(units) = value.and_then(text_units) else {
        return Err(invalid);
    };
    if units.len() > max {
        return Err(invalid);
    }
    let trimmed = trim_units(&units);
    if !empty && trimmed.is_empty() {
        return Err(invalid);
    }
    if units.contains(&0) {
        return Err(invalid);
    }
    Ok(trimmed.to_vec())
}

fn profile_revision(value: Option<&Json>, zero: bool) -> Result<f64> {
    let Some(Json::Number(number)) = value else {
        return Err(Failure::agent("invalid_profile_revision", 400));
    };
    let number = *number;
    if !number.is_finite()
        || number.fract() != 0.0
        || number.abs() > 9_007_199_254_740_991.0
        || number < if zero { 0.0 } else { 1.0 }
    {
        return Err(Failure::agent("invalid_profile_revision", 400));
    }
    Ok(number)
}

fn profile_principal(principal: &str) -> Result<&str> {
    let valid = principal.strip_prefix("web:").is_some_and(|rest| {
        let bytes = rest.as_bytes();
        !bytes.is_empty()
            && bytes.len() <= 160
            && bytes[0].is_ascii_alphanumeric()
            && bytes[1..]
                .iter()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b':' | b'-'))
    });
    if !valid {
        return Err(Failure::agent("profile_owner_unsupported", 403));
    }
    Ok(principal)
}

fn valid_profile_id(value: &Json) -> Option<Vec<u16>> {
    let units = text_units(value)?;
    let text = String::from_utf16(&units).ok()?;
    let rest = text.strip_prefix("profile_")?;
    if rest.len() != 36
        || !rest
            .bytes()
            .all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9' | b'-'))
    {
        return None;
    }
    Some(units)
}

fn valid_provider_pattern(units: &[u16]) -> bool {
    if units.is_empty() || units.len() > 64 {
        return false;
    }
    let alpha = |unit: u16| (u16::from(b'a')..=u16::from(b'z')).contains(&unit);
    let digit = |unit: u16| (u16::from(b'0')..=u16::from(b'9')).contains(&unit);
    (alpha(units[0]) || digit(units[0]))
        && units[1..]
            .iter()
            .all(|unit| alpha(*unit) || digit(*unit) || *unit == u16::from(b'-'))
}

fn valid_driver_pattern(units: &[u16]) -> bool {
    if units.is_empty() || units.len() > 64 {
        return false;
    }
    let alpha = |unit: u16| (u16::from(b'a')..=u16::from(b'z')).contains(&unit);
    let digit = |unit: u16| (u16::from(b'0')..=u16::from(b'9')).contains(&unit);
    alpha(units[0])
        && units[1..]
            .iter()
            .all(|unit| alpha(*unit) || digit(*unit) || *unit == u16::from(b'-'))
}

fn ascii_instance_pattern(units: &[u16]) -> bool {
    if units.len() < 5 || units.len() > 76 {
        return false;
    }
    if units[..4].iter().copied().ne("acp_".encode_utf16()) {
        return false;
    }
    units[4..].iter().all(|unit| {
        *unit <= 0x7f
            && ((*unit as u8).is_ascii_alphanumeric() || matches!(*unit as u8, b'_' | b'-'))
    })
}

fn parse_profile_acp(input: &Json) -> Result<Json> {
    let raw = profile_object(input)?;
    profile_fields(raw, &["driver", "instance"])?;
    let driver = profile_text(field(raw, "driver"), "acp_driver", 64, false)?;
    if !valid_driver_pattern(&driver) {
        return Err(Failure::agent("invalid_profile_acp_driver", 400));
    }
    let mut entries = vec![("driver".to_owned(), text_json(&driver))];
    if let Some(instance) = field(raw, "instance") {
        let instance = profile_text(Some(instance), "acp_instance", 80, false)?;
        if !ascii_instance_pattern(&instance) {
            return Err(Failure::agent("invalid_profile_acp_instance", 400));
        }
        entries.push(("instance".to_owned(), text_json(&instance)));
    }
    Ok(Json::Object(entries))
}

fn parse_profile_config(input: &Json) -> Result<Json> {
    let raw = profile_object(input)?;
    profile_fields(
        raw,
        &[
            "name",
            "avatar",
            "instructions",
            "model",
            "runtime",
            "tools",
            "acp",
        ],
    )?;
    let runtime = match field(raw, "runtime") {
        Some(Json::String(value)) if value == "mso-readonly" => "mso-readonly",
        Some(Json::String(value)) if value == "acp-cli" => "acp-cli",
        _ => return Err(Failure::agent("profile_runtime_unsupported", 422)),
    };
    let acp_input = field(raw, "acp");
    if runtime == "acp-cli" && acp_input.is_none() {
        return Err(Failure::agent("profile_acp_required", 422));
    }
    let acp = if runtime == "acp-cli" {
        Some(parse_profile_acp(acp_input.unwrap_or(&Json::Null))?)
    } else {
        None
    };
    if acp.is_none() && acp_input.is_some() {
        return Err(Failure::agent("unsupported_profile_field", 400));
    }
    let model = profile_object(field(raw, "model").unwrap_or(&Json::Null))?;
    profile_fields(model, &["provider", "model"])?;
    let provider = profile_text(field(model, "provider"), "provider", 64, false)?;
    let model_id = profile_text(field(model, "model"), "model", 200, false)?;
    let provider_text = String::from_utf16_lossy(&provider);
    if !valid_provider_pattern(&provider)
        || provider_text == "constructor"
        || provider_text == "prototype"
        || model_id.iter().any(|unit| is_js_space_unit(*unit))
    {
        return Err(Failure::agent("invalid_profile_model", 400));
    }
    let tools = match field(raw, "tools") {
        Some(Json::Array(items)) => items,
        _ => return Err(Failure::agent("invalid_profile_tools", 400)),
    };
    if tools.len() > PROFILE_READ_TOOLS.len()
        || (0..tools.len())
            .any(|i| (i + 1..tools.len()).any(|j| same_value_zero(&tools[i], &tools[j])))
    {
        return Err(Failure::agent("invalid_profile_tools", 400));
    }
    if tools.iter().any(
        |tool| !matches!(tool, Json::String(name) if PROFILE_READ_TOOLS.contains(&name.as_str())),
    ) {
        return Err(Failure::agent("profile_tool_unsupported", 422));
    }
    if acp.is_some() && !tools.is_empty() {
        return Err(Failure::agent("profile_tool_unsupported", 422));
    }
    let name = profile_text(field(raw, "name"), "name", 80, false)?;
    let empty_string = Json::String(String::new());
    let avatar_value = match field(raw, "avatar") {
        None | Some(Json::Null) => &empty_string,
        Some(value) => value,
    };
    let avatar = profile_text(Some(avatar_value), "avatar", 8, true)?;
    let instructions_value = match field(raw, "instructions") {
        None | Some(Json::Null) => &empty_string,
        Some(value) => value,
    };
    let instructions = profile_text(Some(instructions_value), "instructions", 4000, true)?;
    let mut entries = vec![
        ("name".to_owned(), text_json(&name)),
        ("avatar".to_owned(), text_json(&avatar)),
        ("instructions".to_owned(), text_json(&instructions)),
        (
            "runtime".to_owned(),
            Json::String(if acp.is_some() {
                "acp-cli".to_owned()
            } else {
                "mso-readonly".to_owned()
            }),
        ),
        (
            "model".to_owned(),
            Json::Object(vec![
                ("provider".to_owned(), text_json(&provider)),
                ("model".to_owned(), text_json(&model_id)),
            ]),
        ),
        ("tools".to_owned(), Json::Array(tools.clone())),
    ];
    if let Some(acp) = acp {
        entries.push(("acp".to_owned(), acp));
    }
    Ok(Json::Object(entries))
}

fn valid_date_string(value: &Json) -> bool {
    let Some(units) = text_units(value) else {
        return false;
    };
    let Ok(raw) = String::from_utf16(&units) else {
        return false;
    };
    let text = raw.trim_matches(|c: char| {
        let mut buf = [0u16; 2];
        c.encode_utf16(&mut buf)
            .iter()
            .all(|unit| is_js_space_unit(*unit))
    });
    if text.is_empty() {
        return false;
    }
    // ISO date, optionally with time and zone.
    let date_part = text.get(..10).unwrap_or("");
    if date_part.len() == 10
        && date_part.is_ascii()
        && date_part.as_bytes()[4] == b'-'
        && date_part.as_bytes()[7] == b'-'
        && date_part[..4].bytes().all(|b| b.is_ascii_digit())
        && date_part[5..7].bytes().all(|b| b.is_ascii_digit())
        && date_part[8..].bytes().all(|b| b.is_ascii_digit())
    {
        let year: u32 = date_part[..4].parse().unwrap_or(0);
        let month: u32 = date_part[5..7].parse().unwrap_or(0);
        let day: u32 = date_part[8..].parse().unwrap_or(0);
        if year >= 1 && (1..=12).contains(&month) && (1..=31).contains(&day) {
            let tail = &text[10..];
            if tail.is_empty() {
                return true;
            }
            let time = match tail.strip_prefix('T').or_else(|| tail.strip_prefix(' ')) {
                Some(rest) => rest,
                None => return false,
            };
            let (clock, zone) = split_time_zone(time);
            let mut parts = clock.split(':');
            let (Some(hour), Some(minute)) = (parts.next(), parts.next()) else {
                return false;
            };
            let second = parts.next().unwrap_or("0");
            if parts.next().is_some()
                || hour.is_empty()
                || minute.len() != 2
                || !hour.bytes().all(|b| b.is_ascii_digit())
                || !minute.bytes().all(|b| b.is_ascii_digit())
            {
                return false;
            }
            let second = second.split('.').next().unwrap_or("");
            if second.len() != 2 || !second.bytes().all(|b| b.is_ascii_digit()) {
                return false;
            }
            let hour: u32 = hour.parse().unwrap_or(99);
            let minute: u32 = minute.parse().unwrap_or(99);
            let second: u32 = second.parse().unwrap_or(99);
            if hour > 24 || minute > 59 || second > 60 {
                return false;
            }
            return valid_zone(zone);
        }
        return false;
    }
    // RFC 2822-ish: `Mon, 01 Jan 2027 00:00:00 GMT`
    let body = text
        .split_once(',')
        .map_or(text, |(_, rest)| rest.trim_start());
    let tokens: Vec<&str> = body.split_whitespace().collect();
    if tokens.len() >= 5 {
        let day = tokens[0];
        let month = tokens[1];
        let year = tokens[2];
        let clock = tokens[3];
        let zone = tokens.get(4).copied().unwrap_or("");
        let month_ok = matches!(
            month.to_ascii_lowercase().as_str(),
            "jan"
                | "feb"
                | "mar"
                | "apr"
                | "may"
                | "jun"
                | "jul"
                | "aug"
                | "sep"
                | "oct"
                | "nov"
                | "dec"
        );
        let day_ok = !day.is_empty()
            && day.len() <= 2
            && day.bytes().all(|b| b.is_ascii_digit())
            && (1..=31).contains(&day.parse::<u32>().unwrap_or(0));
        let year_ok = (2..=4).contains(&year.len()) && year.bytes().all(|b| b.is_ascii_digit());
        let mut parts = clock.split(':');
        let clock_ok = matches!((parts.next(), parts.next(), parts.next(), parts.next()), (Some(h), Some(m), Some(s), None)
            if !h.is_empty()
                && h.len() <= 2
                && m.len() == 2
                && s.len() == 2
                && h.bytes().all(|b| b.is_ascii_digit())
                && m.bytes().all(|b| b.is_ascii_digit())
                && s.bytes().all(|b| b.is_ascii_digit())
                && h.parse::<u32>().unwrap_or(99) <= 24
                && m.parse::<u32>().unwrap_or(99) <= 59
                && s.parse::<u32>().unwrap_or(99) <= 60);
        if month_ok
            && day_ok
            && year_ok
            && clock_ok
            && valid_zone(if zone.is_empty() { "GMT" } else { zone })
        {
            return true;
        }
    }
    // V8 also parses a few bare numeric spellings; malformed words stay invalid.
    let trimmed = text.strip_prefix('+').unwrap_or(text);
    trimmed.bytes().all(|b| b.is_ascii_digit()) && !trimmed.is_empty() && trimmed.len() <= 9
}

fn split_time_zone(time: &str) -> (&str, &str) {
    if let Some(clock) = time.strip_suffix('Z').or_else(|| time.strip_suffix('z')) {
        return (clock, "Z");
    }
    if let Some(at) = time.rfind(['+', '-']) {
        if at > 0 && !time[..at].contains(['+', '-']) {
            return (&time[..at], &time[at..]);
        }
    }
    (time, "")
}

fn valid_zone(zone: &str) -> bool {
    if zone.is_empty()
        || matches!(
            zone.to_ascii_uppercase().as_str(),
            "Z" | "GMT" | "UTC" | "UT"
        )
    {
        return true;
    }
    let bytes = zone.as_bytes();
    if bytes.len() == 5 && matches!(bytes[0], b'+' | b'-') {
        return bytes[1..].iter().all(|b| b.is_ascii_digit())
            && zone[1..3].parse::<u32>().is_ok_and(|h| h <= 23)
            && zone[3..].parse::<u32>().is_ok_and(|m| m <= 59);
    }
    if bytes.len() == 6 && matches!(bytes[0], b'+' | b'-') && bytes[3] == b':' {
        return bytes[1..3]
            .iter()
            .chain(bytes[4..].iter())
            .all(|b| b.is_ascii_digit());
    }
    false
}

fn validate_profile_store(value: &Json, owner: &str) -> Result<()> {
    let raw = profile_object(value)?;
    profile_fields(
        raw,
        &["version", "revision", "defaultProfileId", "profiles"],
    )?;
    if !matches!(field(raw, "version"), Some(Json::Number(v)) if *v == 1.0) {
        return Err(Failure::agent("invalid_profile_store", 500));
    }
    let profiles = match field(raw, "profiles") {
        Some(Json::Array(items)) if items.len() <= 100 => items,
        _ => return Err(Failure::agent("invalid_profile_store", 500)),
    };
    profile_revision(field(raw, "revision"), true)?;
    profile_principal(owner)?;
    let mut ids: HashSet<Vec<u16>> = HashSet::new();
    for row in profiles {
        let row_entries = match row {
            Json::Object(entries) => entries,
            _ => return Err(Failure::agent("invalid_profile_record", 500)),
        };
        let id = valid_profile_id(field(row_entries, "id").unwrap_or(&Json::Null))
            .ok_or(Failure::agent("invalid_profile_record", 500))?;
        if ids.contains(&id)
            || !matches!(field(row_entries, "owner"), Some(value) if js_string_eq(value, &Json::String(owner.to_owned())))
            || !matches!(field(row_entries, "enabled"), Some(Json::Bool(_)))
        {
            return Err(Failure::agent("invalid_profile_record", 500));
        }
        profile_fields(
            row_entries,
            &[
                "id",
                "owner",
                "revision",
                "createdAt",
                "updatedAt",
                "enabled",
                "config",
                "clonedFrom",
                "history",
            ],
        )?;
        ids.insert(id);
        let revision = profile_revision(field(row_entries, "revision"), false)?;
        let history = match field(row_entries, "history") {
            Some(Json::Array(items)) if items.len() as f64 == revision && items.len() <= 200 => {
                items
            }
            _ => return Err(Failure::agent("invalid_profile_history", 500)),
        };
        for (index, item) in history.iter().enumerate() {
            let entries = match item {
                Json::Object(entries) => entries,
                _ => return Err(Failure::agent("invalid_profile_history", 500)),
            };
            let revision_ok = matches!(field(entries, "revision"), Some(Json::Number(v)) if *v == (index + 1) as f64);
            let actor_ok = matches!(field(entries, "actor"), Some(value) if js_string_eq(value, &Json::String(owner.to_owned())));
            let at_ok = matches!(field(entries, "at"), Some(value) if valid_date_string(value));
            let enabled_ok = matches!(field(entries, "enabled"), Some(Json::Bool(_)));
            let action_ok = matches!(field(entries, "action"), Some(Json::String(value)) if PROFILE_ACTIONS.contains(&value.as_str()));
            if !revision_ok || !actor_ok || !at_ok || !enabled_ok || !action_ok {
                return Err(Failure::agent("invalid_profile_history", 500));
            }
            profile_fields(
                entries,
                &[
                    "revision", "at", "actor", "action", "reason", "config", "enabled",
                ],
            )?;
            profile_text(field(entries, "reason"), "reason", 400, false)?;
            parse_profile_config(field(entries, "config").unwrap_or(&Json::Null))?;
        }
        let last = history.last().expect("history length equals revision >= 1");
        let normalized = parse_profile_config(field(row_entries, "config").unwrap_or(&Json::Null))?;
        let last_entries = profile_object(last)?;
        let last_config = field(last_entries, "config").unwrap_or(&Json::Null);
        let config_ok =
            ordered_json::to_string(&normalized) == ordered_json::to_string(last_config);
        let same_enabled = match (
            field(row_entries, "enabled"),
            field(last_entries, "enabled"),
        ) {
            (Some(Json::Bool(a)), Some(Json::Bool(b))) => a == b,
            _ => false,
        };
        let same_updated = match (field(row_entries, "updatedAt"), field(last_entries, "at")) {
            (Some(a), Some(b)) => js_string_eq(a, b),
            _ => false,
        };
        let first_entries = profile_object(&history[0])?;
        let same_created = match (field(row_entries, "createdAt"), field(first_entries, "at")) {
            (Some(a), Some(b)) => js_string_eq(a, b),
            _ => false,
        };
        if !config_ok || !same_enabled || !same_updated || !same_created {
            return Err(Failure::agent("invalid_profile_head", 500));
        }
        if let Some(cloned) = field(row_entries, "clonedFrom") {
            if js_truthy(cloned) {
                let cloned_entries = profile_object(cloned)?;
                profile_fields(cloned_entries, &["id", "revision"])?;
                if valid_profile_id(field(cloned_entries, "id").unwrap_or(&Json::Null)).is_none() {
                    return Err(Failure::agent("invalid_profile_clone", 500));
                }
                profile_revision(field(cloned_entries, "revision"), false)?;
            }
        }
    }
    match field(raw, "defaultProfileId") {
        Some(Json::Null) => {}
        Some(default_id) => {
            let found = profiles.iter().any(|row| {
                let entries = match row {
                    Json::Object(entries) => entries,
                    _ => return false,
                };
                field(entries, "enabled") == Some(&Json::Bool(true))
                    && field(entries, "id").is_some_and(|id| js_string_eq(id, default_id))
            });
            if !found {
                return Err(Failure::agent("invalid_profile_default", 500));
            }
        }
        None => return Err(Failure::agent("invalid_profile_default", 500)),
    }
    let total: f64 = profiles
        .iter()
        .map(|row| {
            row.as_object()
                .and_then(|entries| field(entries, "revision"))
                .and_then(|value| match value {
                    Json::Number(number) => Some(*number),
                    _ => None,
                })
                .unwrap_or(0.0)
        })
        .sum();
    if let Some(Json::Number(revision)) = field(raw, "revision") {
        if total != *revision {
            return Err(Failure::agent("invalid_profile_store_revision", 500));
        }
    }
    Ok(())
}

fn empty_profile_store() -> Json {
    Json::Object(vec![
        ("version".to_owned(), Json::Number(1.0)),
        ("revision".to_owned(), Json::Number(0.0)),
        ("defaultProfileId".to_owned(), Json::Null),
        ("profiles".to_owned(), Json::Array(Vec::new())),
    ])
}

// ---- Paths and pinned reads ---------------------------------------------------

fn expand_owner_store_path(value: &str, home: &str) -> std::result::Result<String, ()> {
    if value.contains('\0') {
        return Err(());
    }
    if value == "~" {
        return Ok(home.to_owned());
    }
    if let Some(rest) = value.strip_prefix("~/") {
        return Ok(crate::status::join_home(home, rest));
    }
    Ok(value.to_owned())
}

fn resolve_path(raw: &str) -> std::result::Result<PathBuf, ()> {
    if raw.contains('\0') {
        return Err(());
    }
    let joined = if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        env::current_dir().map_err(|_| ())?.join(raw)
    };
    let mut out = PathBuf::new();
    for component in joined.components() {
        match component {
            Component::RootDir => out.push("/"),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(part) => out.push(part),
            Component::Prefix(_) => return Err(()),
        }
    }
    Ok(out)
}

fn sha256_hex(value: &str) -> String {
    use ring::digest::{digest, SHA256};
    use std::fmt::Write;
    let mut out = String::with_capacity(64);
    for byte in digest(&SHA256, value.as_bytes()).as_ref() {
        write!(out, "{byte:02x}").unwrap();
    }
    out
}

fn agent_profile_file(home: &str, principal: &str) -> Result<PathBuf> {
    let raw = match env::var("OS_AGENT_PROFILES_DIR") {
        Ok(value) => value,
        Err(env::VarError::NotPresent) => format!("{home}/.mso/agent-profiles"),
        Err(_) => return Err(Failure::unavailable()),
    };
    let expanded = expand_owner_store_path(&raw, home).map_err(|_| Failure::unavailable())?;
    let root = resolve_path(&expanded).map_err(|_| Failure::unavailable())?;
    let principal = profile_principal(principal)?;
    Ok(root.join(format!("{}.json", sha256_hex(principal))))
}

fn valid_store_filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 221
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn allowed_roots(home: &str) -> Vec<PathBuf> {
    let mut roots: Vec<String> = Vec::new();
    roots.push(home.to_owned());
    if let Ok(raw) = env::var("OS_FS_WRITE_ROOTS") {
        for entry in raw.split(':').filter(|entry| !entry.is_empty()) {
            roots.push(entry.to_owned());
        }
    }
    for key in STORE_ENV {
        if let Ok(value) = env::var(key) {
            if !value.is_empty() {
                if let Ok(expanded) = expand_owner_store_path(&value, home) {
                    if let Ok(resolved) = resolve_path(&expanded) {
                        if let Some(parent) = resolved.parent() {
                            roots.push(parent.to_string_lossy().into_owned());
                        }
                    }
                }
            }
        }
    }
    for key in DIRECTORY_ENV {
        if let Ok(value) = env::var(key) {
            if !value.is_empty() {
                if let Ok(expanded) = expand_owner_store_path(&value, home) {
                    if let Ok(resolved) = resolve_path(&expanded) {
                        roots.push(resolved.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }
    if env::var("VITEST")
        .ok()
        .is_some_and(|value| !value.is_empty())
    {
        roots.push(env::temp_dir().to_string_lossy().into_owned());
    }
    roots
        .into_iter()
        .filter_map(|root| resolve_path(&expand_owner_store_path(&root, home).ok()?).ok())
        .collect()
}

fn open_directory_chain(parent: &Path) -> std::result::Result<File, ()> {
    use nix::{
        errno::Errno,
        fcntl::{openat, OFlag},
        sys::stat::{mkdirat, Mode},
    };
    let parts: Vec<_> = parent
        .components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_os_string()),
            _ => None,
        })
        .collect();
    if parts.len() > 128 {
        return Err(());
    }
    let flags = OFlag::O_RDONLY | OFlag::O_DIRECTORY | OFlag::O_NOFOLLOW | OFlag::O_CLOEXEC;
    let mut directory = File::open("/").map_err(|_| ())?;
    for part in parts {
        let name = part.to_string_lossy();
        if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
            return Err(());
        }
        let mut opened = openat(&directory, name.as_ref(), flags, Mode::empty());
        if matches!(opened, Err(Errno::ENOENT)) {
            match mkdirat(&directory, name.as_ref(), Mode::from_bits_truncate(0o700)) {
                Ok(()) | Err(Errno::EEXIST) => {}
                Err(_) => return Err(()),
            }
            opened = openat(&directory, name.as_ref(), flags, Mode::empty());
        }
        directory = File::from(opened.map_err(|_| ())?);
    }
    Ok(directory)
}

struct PinnedStore {
    directory: File,
    file_name: String,
}

fn pin_security_store_path(store_path: &Path, home: &str) -> std::result::Result<PinnedStore, ()> {
    let expanded = expand_owner_store_path(&store_path.to_string_lossy(), home)?;
    let absolute = resolve_path(&expanded)?;
    let file_name = absolute
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(())?
        .to_owned();
    if !valid_store_filename(&file_name) {
        return Err(());
    }
    let absolute_text = absolute.to_string_lossy().into_owned();
    let allowed = allowed_roots(home)
        .into_iter()
        .any(|root| absolute_text.starts_with(&format!("{}/", root.to_string_lossy())));
    if !allowed {
        return Err(());
    }
    let parent = absolute.parent().ok_or(())?;
    let directory = open_directory_chain(parent)?;
    let meta = directory.metadata().map_err(|_| ())?;
    if !meta.is_dir()
        || meta.uid() != nix::unistd::Uid::current().as_raw()
        || meta.mode() & 0o022 != 0
    {
        return Err(());
    }
    let real = fs::read_link(format!(
        "/proc/self/fd/{}",
        std::os::unix::io::AsRawFd::as_raw_fd(&directory)
    ))
    .map_err(|_| ())?;
    if real != parent {
        return Err(());
    }
    Ok(PinnedStore {
        directory,
        file_name,
    })
}

fn read_profile_store(home: &str, principal: &str) -> Result<Json> {
    let path = agent_profile_file(home, principal)?;
    let pinned = pin_security_store_path(&path, home).map_err(|_| Failure::unavailable())?;
    use nix::fcntl::{openat, OFlag};
    use nix::sys::stat::Mode;
    let flags = OFlag::O_RDONLY | OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK | OFlag::O_CLOEXEC;
    let file = match openat(
        &pinned.directory,
        pinned.file_name.as_str(),
        flags,
        Mode::empty(),
    ) {
        Ok(fd) => File::from(fd),
        Err(nix::errno::Errno::ENOENT) => return Ok(empty_profile_store()),
        Err(_) => return Err(Failure::unavailable()),
    };
    let meta = file.metadata().map_err(|_| Failure::unavailable())?;
    if !meta.is_file() || meta.len() < 1 || meta.len() > MAX_BYTES {
        return Err(Failure::agent("profile_store_invalid_shape", 500));
    }
    if meta.uid() != nix::unistd::Uid::current().as_raw() || meta.mode() & 0o077 != 0 {
        return Err(Failure::agent("profile_store_unsafe_permissions", 500));
    }
    let mut bytes = Vec::new();
    file.take(MAX_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::unavailable())?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(Failure::agent("profile_store_invalid_shape", 500));
    }
    let parsed = ordered_json::parse_js(&bytes).map_err(|_| Failure::unavailable())?;
    validate_profile_store(&parsed, profile_principal(principal)?)?;
    Ok(parsed)
}

fn read_config(home: &str) -> Json {
    let raw = match env::var("OS_CONFIG_STORE") {
        Ok(value) => value,
        Err(env::VarError::NotPresent) => format!("{home}/.mso/config.json"),
        Err(_) => return Json::Object(Vec::new()),
    };
    let Ok(expanded) = expand_owner_store_path(&raw, home) else {
        return Json::Object(Vec::new());
    };
    let Ok(path) = resolve_path(&expanded) else {
        return Json::Object(Vec::new());
    };
    let Ok(bytes) = fs::read(path) else {
        return Json::Object(Vec::new());
    };
    match ordered_json::parse_js(&bytes) {
        Ok(Json::Object(entries)) => Json::Object(entries),
        _ => Json::Object(Vec::new()),
    }
}

fn js_number_to_string(number: f64) -> String {
    if number.is_nan() {
        return "NaN".to_owned();
    }
    if number.is_infinite() {
        return if number > 0.0 {
            "Infinity"
        } else {
            "-Infinity"
        }
        .to_owned();
    }
    ordered_json::number_to_string(number)
}

fn js_array_join(items: &[Json]) -> String {
    items
        .iter()
        .map(|item| match item {
            Json::Null => String::new(),
            Json::Bool(true) => "true".to_owned(),
            Json::Bool(false) => "false".to_owned(),
            Json::Number(value) => js_number_to_string(*value),
            Json::String(value) => value.clone(),
            Json::String16(units) => String::from_utf16_lossy(units),
            Json::Array(items) => js_array_join(items),
            Json::Object(_) => "[object Object]".to_owned(),
        })
        .collect::<Vec<_>>()
        .join(",")
}

fn property_key(value: &Json) -> String {
    match value {
        Json::Null => "null".to_owned(),
        Json::Bool(true) => "true".to_owned(),
        Json::Bool(false) => "false".to_owned(),
        Json::Number(value) => js_number_to_string(*value),
        Json::String(value) => value.clone(),
        Json::String16(units) => String::from_utf16_lossy(units),
        Json::Array(items) => js_array_join(items),
        Json::Object(_) => "[object Object]".to_owned(),
    }
}

fn default_model_for(provider: &Json) -> Option<Json> {
    let key = property_key(provider);
    let model = match key.as_str() {
        "anthropic" => Some("claude-opus-4-8"),
        "openai" => Some("gpt-4o"),
        "openrouter" => Some("openai/gpt-4o"),
        "google" => Some("gemini-2.0-flash"),
        "groq" => Some("llama-3.3-70b-versatile"),
        "xai" => Some("grok-2-latest"),
        "deepseek" => Some("deepseek-chat"),
        "mistral" => Some("mistral-large-latest"),
        "__proto__" => return Some(Json::Object(Vec::new())),
        "constructor"
        | "hasOwnProperty"
        | "isPrototypeOf"
        | "propertyIsEnumerable"
        | "toLocaleString"
        | "toString"
        | "valueOf"
        | "__defineGetter__"
        | "__defineSetter__"
        | "__lookupGetter__"
        | "__lookupSetter__" => return None,
        _ => Some("gpt-4o"),
    };
    model.map(|value| Json::String(value.to_owned()))
}

fn response_body(store: &Json, config: &Json) -> String {
    let empty = Vec::new();
    let entries = config.as_object().unwrap_or(&empty);
    let provider = field(entries, "provider")
        .filter(|value| js_truthy(value))
        .cloned()
        .unwrap_or_else(|| Json::String(DEFAULT_PROVIDER.to_owned()));
    let model = field(entries, "model")
        .filter(|value| js_truthy(value))
        .cloned()
        .or_else(|| default_model_for(&provider));
    let mut selected = vec![("provider".to_owned(), provider)];
    if let Some(model) = model {
        selected.push(("model".to_owned(), model));
    }
    let store_json = ordered_json::to_string(store);
    let selected_json = ordered_json::to_string(&Json::Object(selected));
    let tools_json = PROFILE_TOOLS_JSON.trim();
    format!("{{\"store\":{store_json},\"selectedModel\":{selected_json},\"tools\":{tools_json}}}")
}

fn native(sessions: &SessionSource, host: Option<&str>, cookie: Option<&str>) -> Outcome {
    if env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
        return Outcome::Reply(error_response("unauthorized", 401));
    }
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return Outcome::Fallback;
    };
    let now = now.as_millis() as f64;
    let (role, session) = match mso_session::lookup(sessions, host, cookie, now) {
        SessionLookup::AskBun(_) => return Outcome::Fallback,
        SessionLookup::Anonymous => {
            return Outcome::Reply(error_response("unauthorized", 401));
        }
        SessionLookup::SignedIn { role, session } => (role, session),
    };
    if role != Role::Owner {
        return Outcome::Reply(error_response("profile_owner_required", 403));
    }
    let Some(home) = crate::config::owner_home() else {
        return Outcome::Fallback;
    };
    let principal = format!("web:{}", session.device_id());
    let store = match read_profile_store(&home, &principal) {
        Ok(store) => store,
        Err(failure) => return Outcome::Reply(failure_response(failure)),
    };
    let config = read_config(&home);
    let body = response_body(&store, &config);
    let Ok(now) = SystemTime::now().duration_since(UNIX_EPOCH) else {
        return Outcome::Fallback;
    };
    match mso_session::live_owner(sessions, host, &session, now.as_millis() as f64) {
        Ok(true) => Outcome::Reply(json_response(200, body)),
        Ok(false) => Outcome::Reply(error_response("profile_owner_session_revoked", 403)),
        Err(_) => Outcome::Fallback,
    }
}

fn fallback_target(uri: &Uri) -> String {
    let canonical = if uri.path() == format!("{AGENT_PROFILES}/") {
        AGENT_PROFILES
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
        let rejected = crate::devices::rejected(method.clone(), headers.clone());
        if method == Method::POST && rejected.status() != StatusCode::FORBIDDEN {
            return routes::not_ported(uri).await.into_response();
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
            fallback.headers_mut().insert(
                header::CACHE_CONTROL,
                HeaderValue::from_static("private, no-store"),
            );
            crate::baseline_security(&mut fallback);
            fallback
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parsed(raw: &str) -> Json {
        ordered_json::parse(raw.as_bytes()).unwrap()
    }

    fn config(runtime: &str, acp: Option<&str>, tools: &str) -> String {
        let acp = acp
            .map(|value| format!(",\"acp\":{value}"))
            .unwrap_or_default();
        format!(
            r#"{{"name":" Reader ","avatar":"RR","instructions":"","runtime":"{runtime}","model":{{"provider":"owner","model":"exact/model"}},"tools":{tools}{acp}}}"#
        )
    }

    #[test]
    fn rejects_extra_fields_secrets_and_unknown_tools_before_returning() {
        let good = config("mso-readonly", None, r#"["fs_read"]"#);
        assert!(parse_profile_config(&parsed(&good)).is_ok());
        for (raw, code, status) in [
            (
                parsed(
                    r#"{"name":"x","runtime":"mso-readonly","model":{"provider":"p","model":"m"},"tools":[],"apiKey":"secret"}"#,
                ),
                "unsupported_profile_field",
                400,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"acp","model":{"provider":"p","model":"m"},"tools":[]}"#,
                ),
                "profile_runtime_unsupported",
                422,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"acp-cli","model":{"provider":"p","model":"m"},"tools":[]}"#,
                ),
                "profile_acp_required",
                422,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"acp-cli","acp":{"driver":"opencode"},"model":{"provider":"p","model":"m"},"tools":["fs_read"]}"#,
                ),
                "profile_tool_unsupported",
                422,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"mso-readonly","model":{"provider":"constructor","model":"m"},"tools":[]}"#,
                ),
                "invalid_profile_model",
                400,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"mso-readonly","model":{"provider":"p","model":"bad model"},"tools":[]}"#,
                ),
                "invalid_profile_model",
                400,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"mso-readonly","model":{"provider":"p","model":"m"},"tools":["fs_read","fs_read"]}"#,
                ),
                "invalid_profile_tools",
                400,
            ),
            (
                parsed(
                    r#"{"name":"x","runtime":"mso-readonly","model":{"provider":"p","model":"m"},"tools":["exec_run"]}"#,
                ),
                "profile_tool_unsupported",
                422,
            ),
        ] {
            let failure = parse_profile_config(&raw).unwrap_err();
            assert_eq!((failure.code, failure.status), (code, status));
        }
        let acp = parse_profile_config(&parsed(&config(
            "acp-cli",
            Some(r#"{"driver":"opencode","instance":"acp_one"}"#),
            "[]",
        )))
        .unwrap();
        assert_eq!(
            ordered_json::to_string(&acp),
            r#"{"name":"Reader","avatar":"RR","instructions":"","runtime":"acp-cli","model":{"provider":"owner","model":"exact/model"},"tools":[],"acp":{"driver":"opencode","instance":"acp_one"}}"#
        );
    }

    #[test]
    fn validates_store_head_revision_and_head_fields() {
        let owner = "web:aaaaaaaaaaaaaaaa";
        let empty = empty_profile_store();
        assert_eq!(validate_profile_store(&empty, owner), Ok(()));
        let config = r#"{"name":"Reader","avatar":"","instructions":"","runtime":"mso-readonly","model":{"provider":"owner","model":"exact/model"},"tools":["fs_read"]}"#;
        let store = format!(
            r#"{{"version":1,"revision":1,"defaultProfileId":"profile_00000000-0000-4000-8000-000000000001","profiles":[{{"id":"profile_00000000-0000-4000-8000-000000000001","owner":"{owner}","revision":1,"createdAt":"2027-01-01T00:00:00.000Z","updatedAt":"2027-01-01T00:00:00.000Z","enabled":true,"config":{config},"history":[{{"revision":1,"at":"2027-01-01T00:00:00.000Z","actor":"{owner}","action":"create","reason":"created","config":{config},"enabled":true}}]}}]}}"#
        );
        assert_eq!(validate_profile_store(&parsed(&store), owner), Ok(()));
        let bad = store.replacen(
            r#""actor":"web:aaaaaaaaaaaaaaaa""#,
            r#""actor":"web:bbbbbbbbbbbbbbbb""#,
            1,
        );
        let failure = validate_profile_store(&parsed(&bad), owner).unwrap_err();
        assert_eq!(
            (failure.code, failure.status),
            ("invalid_profile_history", 500)
        );
        let bad = store.replacen(
            r#""reason":"created""#,
            r#""reason":"created","extra":1"#,
            1,
        );
        let failure = validate_profile_store(&parsed(&bad), owner).unwrap_err();
        assert_eq!(
            (failure.code, failure.status),
            ("unsupported_profile_field", 400)
        );
        let bad = store.replacen(r#""enabled":true"#, r#""enabled":false"#, 1);
        let failure = validate_profile_store(&parsed(&bad), owner).unwrap_err();
        assert_eq!(
            (failure.code, failure.status),
            ("invalid_profile_head", 500)
        );
        let bad = store.replacen(
            r#""revision":1,"defaultProfileId""#,
            r#""revision":2,"defaultProfileId""#,
            1,
        );
        let failure = validate_profile_store(&parsed(&bad), owner).unwrap_err();
        assert_eq!(
            (failure.code, failure.status),
            ("invalid_profile_store_revision", 500)
        );
        assert_eq!(
            profile_revision(Some(&Json::Number(1.5)), false)
                .unwrap_err()
                .code,
            "invalid_profile_revision"
        );
    }

    #[test]
    fn selected_model_defaults_and_catalog_order_are_fixed() {
        let store = empty_profile_store();
        let empty = Json::Object(Vec::new());
        let body = response_body(&store, &empty);
        assert!(body.starts_with(
            r#"{"store":{"version":1,"revision":0,"defaultProfileId":null,"profiles":[]},"selectedModel":{"provider":"anthropic","model":"claude-opus-4-8"},"tools":[{"name":"fs_list""#
        ));
        assert!(body.ends_with(r#"{"name":"vps_status","description":"Return one bounded operator overview of this VPS: health, top processes, managed apps, Camoufox state and masked infrastructure-provider readiness. This aggregates existing safe primitives without replacing them."}]}"#));
        let custom = parsed(r#"{"provider":"unknown","model":""}"#);
        let body = response_body(&store, &custom);
        assert!(body.contains(r#""selectedModel":{"provider":"unknown","model":"gpt-4o"}"#));
        let chosen = parsed(r#"{"provider":"openai","model":"exact"}"#);
        assert!(response_body(&store, &chosen)
            .contains(r#""selectedModel":{"provider":"openai","model":"exact"}"#));
        let proto = parsed(r#"{"provider":"constructor"}"#);
        assert!(
            response_body(&store, &proto).contains(r#""selectedModel":{"provider":"constructor"}"#)
        );
    }
}
