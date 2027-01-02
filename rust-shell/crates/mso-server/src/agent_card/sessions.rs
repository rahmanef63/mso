//! Read-only `resolveAgentSessionOwnerRef`: the durable session files under
//! `~/.mso/agent-sessions` and the selector rules in `lib/agent/session-query.ts`.

use crate::ordered_json::{self, Json, ParseError};
use icu_normalizer::DecomposingNormalizerBorrowed;
use ring::digest::{digest, SHA256};
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ResolveFailure {
    Invalid,
    Unsupported,
}

const MAX_SESSION_BYTES: u64 = 16 * 1024 * 1024;
const SESSION_ID: &str = "00000000_000000_00000000";

const FAMILIAR_NAMES: [&str; 80] = [
    "milo", "luna", "nara", "rio", "rafi", "niko", "maya", "zara", "leo", "kira", "bimo", "tara",
    "naya", "ari", "dino", "sora", "lio", "mira", "noah", "nino", "riko", "sana", "theo", "vivi",
    "yuki", "zeno", "coco", "ruby", "olive", "hazel", "max", "sam", "ben", "eli", "kai", "ivy",
    "joy", "finn", "hugo", "lily", "nico", "remi", "tobi", "nova", "alma", "cora", "dara", "ezra",
    "faye", "gabi", "hana", "iris", "juno", "luca", "mika", "nala", "omar", "piko", "raya", "suki",
    "timo", "vera", "wren", "yara", "zane", "adit", "bela", "cali", "dika", "eko", "fara", "gino",
    "hadi", "ika", "jaka", "kano", "lani", "miko", "navi", "raka",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SessionCard {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone)]
struct Record {
    id: String,
    title: String,
    source_is_cli: bool,
    history_nonempty: bool,
    title_source_default_or_manual: bool,
    name: String,
    cwd: Option<String>,
    updated_at: Option<String>,
}

fn trim_js(value: &str) -> &str {
    value.trim_matches(crate::reads::js_space)
}

fn truthy(value: &Json) -> bool {
    match value {
        Json::Null => false,
        Json::Bool(value) => *value,
        Json::Number(number) => *number != 0.0 && !number.is_nan(),
        Json::String(text) => !text.is_empty(),
        Json::Array(_) | Json::Object(_) => true,
    }
}

fn js_string(value: Option<&Json>, fallback: &str) -> String {
    match value {
        None | Some(Json::Null) => fallback.to_owned(),
        Some(Json::String(text)) => text.clone(),
        Some(Json::Bool(true)) => "true".to_owned(),
        Some(Json::Bool(false)) => "false".to_owned(),
        Some(Json::Number(number)) => ordered_json::number_to_string(*number),
        Some(Json::Array(_)) | Some(Json::Object(_)) => fallback.to_owned(),
    }
}

fn slice_utf16(text: &str, limit: usize) -> Option<String> {
    let mut out = String::new();
    let mut used = 0;
    for ch in text.chars() {
        let width = ch.len_utf16();
        if used + width > limit {
            if width == 2 && used + 1 == limit {
                // JavaScript slice(0, 120) keeps the lone high surrogate.
                return None;
            }
            break;
        }
        used += width;
        out.push(ch);
    }
    Some(out)
}

fn collapse_space(text: &str) -> String {
    let mut out = String::new();
    let mut pending_space = false;
    for ch in text.chars() {
        if crate::reads::js_space(ch) {
            pending_space = !out.is_empty();
        } else {
            if pending_space {
                out.push(' ');
                pending_space = false;
            }
            out.push(ch);
        }
    }
    out
}

fn safe_title(value: Option<&Json>) -> Result<String, ResolveFailure> {
    let raw = js_string(value, "MSO Agent session");
    // /[\r\n\t]+/g -> " "
    let mut replaced = String::with_capacity(raw.len());
    let mut in_run = false;
    for ch in raw.chars() {
        if matches!(ch, '\r' | '\n' | '\t') {
            if !in_run {
                replaced.push(' ');
                in_run = true;
            }
        } else {
            in_run = false;
            replaced.push(ch);
        }
    }
    let collapsed = collapse_space(&replaced);
    let trimmed = trim_js(&collapsed);
    let base = if trimmed.is_empty() {
        "MSO Agent session"
    } else {
        trimmed
    };
    let sliced = slice_utf16(base, 120).ok_or(ResolveFailure::Unsupported)?;
    if sliced.is_empty() {
        Ok("MSO Agent session".to_owned())
    } else {
        Ok(sliced)
    }
}

fn nfkd(text: &str) -> String {
    DecomposingNormalizerBorrowed::new_nfkd()
        .normalize(text)
        .into_owned()
}

fn normalized_part(value: &str) -> String {
    let folded = nfkd(value);
    let mut lower = String::with_capacity(folded.len());
    for ch in folded.chars() {
        if !('\u{0300}'..='\u{036f}').contains(&ch) {
            lower.extend(ch.to_lowercase());
        }
    }
    let mut out = String::with_capacity(lower.len());
    let mut in_gap = false;
    for ch in lower.chars() {
        if ch.is_ascii_lowercase() || ch.is_ascii_digit() {
            if in_gap {
                out.push('-');
                in_gap = false;
            }
            out.push(ch);
        } else {
            in_gap = true;
        }
    }
    if in_gap {
        out.push('-');
    }
    out
}

fn trim_one_hyphen(value: &str) -> &str {
    let value = value.strip_prefix('-').unwrap_or(value);
    value.strip_suffix('-').unwrap_or(value)
}

fn trim_trailing_hyphen(value: &str) -> &str {
    value.strip_suffix('-').unwrap_or(value)
}

fn normalize_agent_session_name(value: &str) -> String {
    let trimmed = trim_js(value);
    let without_at = trimmed.strip_prefix('@').unwrap_or(trimmed);
    let without_bracket = without_at.strip_prefix('[').unwrap_or(without_at);
    let without_bracket = without_bracket.strip_suffix(']').unwrap_or(without_bracket);
    let cleaned = normalized_part(without_bracket);
    let cleaned = trim_one_hyphen(&cleaned);
    let cleaned = cleaned.get(..24.min(cleaned.len())).unwrap_or(cleaned);
    let cleaned = trim_trailing_hyphen(cleaned);
    let bytes = cleaned.as_bytes();
    let valid = (2..=24).contains(&bytes.len())
        && bytes[0].is_ascii_lowercase()
        && bytes
            .iter()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'-');
    if valid {
        cleaned.to_owned()
    } else {
        String::new()
    }
}

fn label_part(value: &str, max: usize) -> String {
    let trimmed = trim_js(value);
    let cleaned = normalized_part(trimmed);
    let cleaned = trim_one_hyphen(&cleaned);
    let cleaned = cleaned.get(..max.min(cleaned.len())).unwrap_or(cleaned);
    trim_trailing_hyphen(cleaned).to_owned()
}

fn agent_session_label(name: &str, title: &str, cwd: Option<&str>) -> String {
    let agent = {
        let normalized = normalize_agent_session_name(name);
        if !normalized.is_empty() {
            normalized
        } else {
            let part = label_part(name, 24);
            if !part.is_empty() {
                part
            } else {
                "agent".to_owned()
            }
        }
    };
    let cwd_leaf = cwd
        .unwrap_or_default()
        .split(['/', '\\'])
        .rfind(|part| !part.is_empty())
        .unwrap_or("");
    let context = {
        let title_part = label_part(title, 48);
        if !title_part.is_empty() {
            title_part
        } else {
            let cwd_part = label_part(cwd_leaf, 48);
            if !cwd_part.is_empty() {
                cwd_part
            } else {
                "session".to_owned()
            }
        }
    };
    let joined = format!("{agent}-{context}");
    let sliced = joined.get(..80.min(joined.len())).unwrap_or(&joined);
    trim_trailing_hyphen(sliced).to_owned()
}

fn legacy_agent_session_name(id: &str) -> String {
    let id_digest = digest(&SHA256, id.as_bytes());
    let bytes = id_digest.as_ref();
    let index = u16::from_be_bytes([bytes[0], bytes[1]]) as usize % FAMILIAR_NAMES.len();
    let suffix_digest = digest(&SHA256, format!("legacy:{id}").as_bytes());
    let hex: String = suffix_digest.as_ref()[..2]
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    format!("{}-{}", FAMILIAR_NAMES[index], hex)
}

fn valid_session_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == SESSION_ID.len()
        && bytes[..8].iter().all(u8::is_ascii_digit)
        && bytes[8] == b'_'
        && bytes[9..15].iter().all(u8::is_ascii_digit)
        && bytes[15] == b'_'
        && bytes[16..]
            .iter()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn resolve_path(raw: &str) -> PathBuf {
    let path = Path::new(raw);
    let mut joined = if path.is_absolute() {
        PathBuf::from("/")
    } else {
        std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"))
    };
    for component in path.components() {
        match component {
            Component::RootDir => joined = PathBuf::from("/"),
            Component::CurDir => {}
            Component::ParentDir => {
                joined.pop();
            }
            Component::Normal(name) => joined.push(name),
            Component::Prefix(_) => {}
        }
    }
    joined
}

fn home_dir() -> Option<String> {
    std::env::var("HOME").ok()
}

fn sessions_root() -> Option<PathBuf> {
    let home = home_dir()?;
    let raw = std::env::var("OS_AGENT_SESSIONS_DIR").ok();
    let configured = match raw.as_deref() {
        Some(value) if !value.is_empty() => value,
        _ => return Some(resolve_path(&format!("{home}/.mso/agent-sessions"))),
    };
    let expanded = if configured == "~" {
        home.clone()
    } else if let Some(rest) = configured.strip_prefix("~/") {
        format!("{home}/{rest}")
    } else {
        configured.to_owned()
    };
    Some(resolve_path(&expanded))
}

fn read_session_file(root: &Path, id: &str) -> Result<Option<Record>, ResolveFailure> {
    if !valid_session_id(id) {
        return Err(ResolveFailure::Invalid);
    }
    let path = root.join(format!("{id}.json"));
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    let file = match options.open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(ResolveFailure::Invalid),
    };
    let metadata = file.metadata().map_err(|_| ResolveFailure::Invalid)?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_SESSION_BYTES {
        return Err(ResolveFailure::Invalid);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.mode() & 0o077 != 0 {
            return Err(ResolveFailure::Invalid);
        }
        #[cfg(target_os = "linux")]
        if metadata.uid() != nix::unistd::geteuid().as_raw() {
            return Err(ResolveFailure::Invalid);
        }
    }
    let mut bytes = Vec::new();
    file.take(MAX_SESSION_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ResolveFailure::Invalid)?;
    if bytes.len() as u64 > MAX_SESSION_BYTES {
        return Err(ResolveFailure::Invalid);
    }
    let raw = match ordered_json::parse(&bytes) {
        Ok(value) => value,
        Err(ParseError::Invalid) => return Err(ResolveFailure::Invalid),
        Err(ParseError::Unsupported) => return Err(ResolveFailure::Unsupported),
    };
    let object = raw.as_object().ok_or(ResolveFailure::Invalid)?;
    let raw = Json::Object(object.to_vec());
    if raw.get("id").and_then(Json::as_str) != Some(id) {
        return Err(ResolveFailure::Invalid);
    }
    if !raw.get("principalHash").is_some_and(truthy) || !raw.get("source").is_some_and(truthy) {
        return Err(ResolveFailure::Invalid);
    }
    let source_is_cli = raw.get("source").and_then(Json::as_str) == Some("cli");
    let title = safe_title(raw.get("title"))?;
    let title_source = raw.get("titleSource");
    let default_or_manual = match title_source {
        Some(value) if truthy(value) => {
            matches!(value.as_str(), Some("default" | "manual"))
        }
        _ => {
            let lower = title.to_lowercase();
            [
                "mso agent session",
                "chatgpt/mcp",
                "chatgpt session",
                "mcp legacy session",
            ]
            .iter()
            .any(|prefix| lower.starts_with(prefix))
        }
    };
    let name_raw = raw
        .get("name")
        .map(|v| js_string(Some(v), ""))
        .unwrap_or_default();
    let normalized = normalize_agent_session_name(&name_raw);
    let name = if normalized.is_empty() {
        legacy_agent_session_name(id)
    } else {
        normalized
    };
    let cwd = raw.get("cwd").and_then(Json::as_str).map(str::to_owned);
    let history_nonempty = raw
        .get("history")
        .and_then(Json::as_array)
        .is_some_and(|items| !items.is_empty());
    let updated_at = match raw.get("updatedAt") {
        Some(Json::String(text)) => Some(text.clone()),
        _ => None,
    };
    Ok(Some(Record {
        id: id.to_owned(),
        title,
        source_is_cli,
        history_nonempty,
        title_source_default_or_manual: default_or_manual,
        name,
        cwd,
        updated_at,
    }))
}

fn list_records() -> Result<Vec<Record>, ResolveFailure> {
    let root = sessions_root().ok_or(ResolveFailure::Invalid)?;
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(ResolveFailure::Invalid),
    };
    let mut ids = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|_| ResolveFailure::Invalid)?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else { continue };
        let Some(stem) = name.strip_suffix(".json") else {
            continue;
        };
        if valid_session_id(stem) {
            ids.push(stem.to_owned());
        }
    }
    ids.sort();
    let mut records = Vec::new();
    for id in ids {
        // SessionFilesCache drops an unreadable, unsafe or malformed file and keeps
        // the remaining records; a valid file carrying a lone surrogate falls back
        // to the loopback Bun process instead of silently dropping the session.
        match read_session_file(&root, &id) {
            Ok(Some(record)) => records.push(record),
            Ok(None) | Err(ResolveFailure::Invalid) => {}
            Err(ResolveFailure::Unsupported) => return Err(ResolveFailure::Unsupported),
        }
    }
    Ok(records)
}

fn clean_ref(value: &str) -> String {
    let trimmed = trim_js(value);
    if let Some(rest) = trimmed.strip_prefix('-') {
        if valid_session_id(rest) {
            return rest.to_owned();
        }
    }
    trimmed.to_owned()
}

fn normalize_agent_session_cwd(value: &str) -> Result<String, ()> {
    let raw = trim_js(value);
    if raw.is_empty() {
        return Err(());
    }
    if raw.contains(['\r', '\n', '\0']) || raw.len() > 4 * 1024 {
        return Err(());
    }
    let expanded = if raw == "~" {
        home_dir().ok_or(())?
    } else if let Some(rest) = raw.strip_prefix("~/") {
        format!("{}/{}", home_dir().ok_or(())?, rest)
    } else {
        raw.to_owned()
    };
    if !Path::new(&expanded).is_absolute() {
        return Err(());
    }
    Ok(resolve_path(&expanded).to_string_lossy().into_owned())
}

fn session_cwd_ref_match(cwd: Option<&str>, ref_value: &str) -> bool {
    let Some(cwd) = cwd.filter(|value| !value.is_empty()) else {
        return false;
    };
    let query = trim_js(ref_value);
    if query.is_empty() {
        return false;
    }
    if query.starts_with('/') || query == "~" || query.starts_with("~/") {
        let Ok(normalized) = normalize_agent_session_cwd(query) else {
            return false;
        };
        return Path::new(&normalized) == resolve_path(cwd);
    }
    let normalized = resolve_path(cwd);
    let base = normalized
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("");
    base.eq_ignore_ascii_case(query)
}

fn choose_record(records: Vec<Record>, ref_value: &str) -> Result<SessionCard, ()> {
    let mut resumable: Vec<Record> = records
        .into_iter()
        .filter(|row| {
            let empty_default_cli = row.source_is_cli
                && !row.history_nonempty
                && row.title == "MSO Agent session"
                && row.title_source_default_or_manual;
            !empty_default_cli
        })
        .collect();
    if resumable.is_empty() {
        return Err(());
    }
    if resumable.len() > 1 {
        for row in &resumable {
            row.updated_at.as_ref().ok_or(())?;
        }
        resumable.sort_by(|a, b| {
            b.updated_at
                .as_deref()
                .unwrap_or("")
                .cmp(a.updated_at.as_deref().unwrap_or(""))
        });
    }
    let card = |row: &Record| SessionCard {
        id: row.id.clone(),
        title: row.title.clone(),
    };
    let reference = clean_ref(ref_value);
    let query = reference.to_lowercase();
    if reference.is_empty() || query == "latest" || query == "continue" {
        return Ok(card(&resumable[0]));
    }
    let labels: Vec<&Record> = resumable
        .iter()
        .filter(|row| agent_session_label(&row.name, &row.title, row.cwd.as_deref()) == query)
        .collect();
    if labels.len() == 1 {
        return Ok(card(labels[0]));
    }
    if labels.len() > 1 {
        return Err(());
    }
    if let Some(exact) = resumable.iter().find(|row| row.id == reference) {
        return Ok(card(exact));
    }
    let wanted_name = query.strip_prefix('@').unwrap_or(&query);
    let names: Vec<&Record> = resumable
        .iter()
        .filter(|row| row.name.to_lowercase() == wanted_name)
        .collect();
    if names.len() == 1 {
        return Ok(card(names[0]));
    }
    if names.len() > 1 {
        return Err(());
    }
    let is_index = reference.len() <= 4
        && !reference.is_empty()
        && reference.as_bytes()[0].is_ascii_digit()
        && reference.as_bytes()[0] != b'0'
        && reference.bytes().all(|b| b.is_ascii_digit());
    if is_index {
        let index: usize = reference.parse().map_err(|_| ())?;
        return resumable.get(index - 1).map(card).ok_or(());
    }
    let id_matches: Vec<&Record> = resumable
        .iter()
        .filter(|row| {
            let id = row.id.to_lowercase();
            id.starts_with(&query) || id.ends_with(&query)
        })
        .collect();
    if id_matches.len() == 1 {
        return Ok(card(id_matches[0]));
    }
    let cwd_matches: Vec<&Record> = resumable
        .iter()
        .filter(|row| session_cwd_ref_match(row.cwd.as_deref(), &reference))
        .collect();
    if cwd_matches.len() == 1 {
        return Ok(card(cwd_matches[0]));
    }
    if cwd_matches.len() > 1 {
        return Err(());
    }
    let exact_title: Vec<&Record> = resumable
        .iter()
        .filter(|row| row.title.to_lowercase() == query)
        .collect();
    if exact_title.len() == 1 {
        return Ok(card(exact_title[0]));
    }
    let title_prefix: Vec<&Record> = resumable
        .iter()
        .filter(|row| row.title.to_lowercase().starts_with(&query))
        .collect();
    if title_prefix.len() == 1 {
        return Ok(card(title_prefix[0]));
    }
    let fuzzy_title: Vec<&Record> = resumable
        .iter()
        .filter(|row| row.title.to_lowercase().contains(&query))
        .collect();
    if fuzzy_title.len() == 1 {
        return Ok(card(fuzzy_title[0]));
    }
    let mut unique: Vec<&Record> = Vec::new();
    for row in id_matches
        .into_iter()
        .chain(exact_title)
        .chain(title_prefix)
        .chain(fuzzy_title)
    {
        if !unique.iter().any(|existing| existing.id == row.id) {
            unique.push(row);
        }
    }
    if unique.len() > 1 {
        return Err(());
    }
    Err(())
}

pub fn resolve_owner_ref(value: &str) -> Result<SessionCard, ResolveFailure> {
    let records = list_records()?;
    choose_record(records, value).map_err(|_| ResolveFailure::Invalid)
}

/// Exposed for unit tests without touching the process environment.
#[cfg(test)]
pub(crate) fn choose_for_test(
    records: Vec<(String, String, Option<String>)>,
    value: &str,
) -> Result<(String, String), ()> {
    let records = records
        .into_iter()
        .map(|(id, title, updated_at)| Record {
            id,
            title: safe_title(Some(&Json::String(title))).unwrap(),
            source_is_cli: false,
            history_nonempty: true,
            title_source_default_or_manual: false,
            name: "milo".to_owned(),
            cwd: None,
            updated_at,
        })
        .collect();
    choose_record(records, value).map(|card| (card.id, card.title))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_names_and_legacy_hashes() {
        let normalizer = DecomposingNormalizerBorrowed::new_nfkd();
        assert_eq!(normalizer.normalize("Caf\u{e9}!"), "Cafe\u{301}!");
        assert_eq!(normalize_agent_session_name("  @Luna!  "), "luna");
        assert_eq!(normalize_agent_session_name("[Rafi]"), "rafi");
        assert_eq!(normalize_agent_session_name("x"), "");
        assert_eq!(normalize_agent_session_name("a"), "");
        let legacy = legacy_agent_session_name("20260102_010203_abcdef01");
        assert_eq!(legacy.len(), 9);
        assert!(legacy.contains('-'));
    }

    #[test]
    fn formats_labels_titles_and_utf16_bounds() {
        assert_eq!(
            agent_session_label("Luna!", "  Beta   Session  ", None),
            "luna-beta-session"
        );
        assert_eq!(
            safe_title(Some(&Json::String("a\n\tb".into()))).unwrap(),
            "a b"
        );
        let long = "x".repeat(130);
        assert_eq!(
            safe_title(Some(&Json::String(long)))
                .unwrap()
                .chars()
                .count(),
            120
        );
        let mut astral = "x".repeat(119);
        astral.push('\u{1f600}');
        assert_eq!(
            safe_title(Some(&Json::String(astral))),
            Err(ResolveFailure::Unsupported)
        );
        assert_eq!(
            clean_ref("-20260102_010203_abcdef01"),
            "20260102_010203_abcdef01"
        );
        assert_eq!(clean_ref("-other"), "-other");
    }

    #[test]
    fn selects_by_index_id_and_title() {
        let records = vec![
            (
                "20260102_010203_abcdef01".to_owned(),
                "Alpha".to_owned(),
                Some("2026-01-01T00:00:00.000Z".to_owned()),
            ),
            (
                "20260102_010204_abcdef02".to_owned(),
                "Beta".to_owned(),
                Some("2026-01-03T00:00:00.000Z".to_owned()),
            ),
        ];
        assert_eq!(
            choose_for_test(records.clone(), "latest").unwrap().1,
            "Beta"
        );
        assert_eq!(choose_for_test(records.clone(), "1").unwrap().1, "Beta");
        assert_eq!(
            choose_for_test(records, "20260102_010203_abcdef01")
                .unwrap()
                .1,
            "Alpha"
        );
    }

    #[test]
    fn rejects_missing_or_ambiguous_references() {
        let records = vec![
            (
                "20260102_010203_abcdef01".to_owned(),
                "Same".to_owned(),
                Some("2026-01-01T00:00:00.000Z".to_owned()),
            ),
            (
                "20260102_010204_abcdef02".to_owned(),
                "Same".to_owned(),
                Some("2026-01-02T00:00:00.000Z".to_owned()),
            ),
        ];
        assert!(choose_for_test(records.clone(), "same").is_err());
        assert!(choose_for_test(records, "nothing").is_err());
    }
}
