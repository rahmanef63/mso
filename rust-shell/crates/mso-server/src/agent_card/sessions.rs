//! Read-only `resolveAgentSessionOwnerRef`: the durable session files under
//! `~/.mso/agent-sessions` and the selector rules in `lib/agent/session-query.ts`.

use crate::ordered_json::{self, Json};
use icu_normalizer::DecomposingNormalizerBorrowed;
use ring::digest::{digest, SHA256};
use std::{
    fs,
    io::Read,
    path::{Component, Path, PathBuf},
};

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
    pub title_units: Vec<u16>,
}

#[derive(Debug, Clone)]
struct Record {
    id: String,
    title: String,
    title_units: Vec<u16>,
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
        Json::String16(units) => !units.is_empty(),
        Json::Array(_) | Json::Object(_) => true,
    }
}

fn js_units_of(value: &Json) -> Option<Vec<u16>> {
    Some(match value {
        Json::Null => Vec::new(),
        Json::Bool(true) => "true".encode_utf16().collect(),
        Json::Bool(false) => "false".encode_utf16().collect(),
        Json::Number(number) => ordered_json::number_to_string(*number)
            .encode_utf16()
            .collect(),
        Json::String(text) => text.encode_utf16().collect(),
        Json::String16(units) => units.clone(),
        Json::Array(items) => {
            let mut out = Vec::new();
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(b',' as u16);
                }
                if !matches!(item, Json::Null) {
                    out.extend(js_units_of(item)?);
                }
            }
            out
        }
        Json::Object(pairs) => {
            if pairs.iter().any(|(key, _)| key == "toString") {
                return None;
            }
            "[object Object]".encode_utf16().collect()
        }
    })
}

fn js_string(value: Option<&Json>, fallback: &str) -> Option<String> {
    match value {
        None | Some(Json::Null) => Some(fallback.to_owned()),
        Some(value) => js_units_of(value).map(|units| String::from_utf16_lossy(&units)),
    }
}

fn decode_utf16_at(units: &[u16], at: usize) -> (Option<char>, usize) {
    let unit = units[at];
    if (0xd800..=0xdbff).contains(&unit)
        && units
            .get(at + 1)
            .is_some_and(|low| (0xdc00..=0xdfff).contains(low))
    {
        let low = units[at + 1];
        let code = 0x10000 + (((unit as u32) - 0xd800) << 10) + ((low as u32) - 0xdc00);
        (char::from_u32(code), 2)
    } else {
        (char::from_u32(unit as u32), 1)
    }
}

fn safe_title(value: Option<&Json>) -> Option<(String, Vec<u16>)> {
    let raw = match value {
        None | Some(Json::Null) => "MSO Agent session".encode_utf16().collect(),
        Some(value) => js_units_of(value)?,
    };
    // /[\r\n\t]+/g -> " "
    let mut replaced: Vec<u16> = Vec::with_capacity(raw.len());
    let mut in_run = false;
    for unit in raw {
        if matches!(unit, 0x0d | 0x0a | 0x09) {
            if !in_run {
                replaced.push(b' ' as u16);
                in_run = true;
            }
        } else {
            in_run = false;
            replaced.push(unit);
        }
    }
    let mut collapsed: Vec<u16> = Vec::with_capacity(replaced.len());
    let mut pending_space = false;
    let mut at = 0;
    while at < replaced.len() {
        let (ch, width) = decode_utf16_at(&replaced, at);
        if ch.is_some_and(crate::reads::js_space) {
            if !collapsed.is_empty() {
                pending_space = true;
            }
        } else {
            if pending_space {
                collapsed.push(b' ' as u16);
                pending_space = false;
            }
            collapsed.extend_from_slice(&replaced[at..at + width]);
        }
        at += width;
    }
    if collapsed.is_empty() {
        collapsed = "MSO Agent session".encode_utf16().collect();
    }
    if collapsed.len() > 120 {
        collapsed.truncate(120);
    }
    Some((String::from_utf16_lossy(&collapsed), collapsed))
}

fn is_combining(ch: char) -> bool {
    matches!(
        ch,
        '\u{0300}'..='\u{036f}'
            | '\u{1ab0}'..='\u{1aff}'
            | '\u{1dc0}'..='\u{1dff}'
            | '\u{20d0}'..='\u{20ff}'
            | '\u{fe20}'..='\u{fe2f}'
    )
}

fn js_lowercase(value: &str) -> String {
    let lowered = value.to_lowercase();
    let chars: Vec<char> = lowered.chars().collect();
    let mut out = String::with_capacity(lowered.len());
    for (index, &ch) in chars.iter().enumerate() {
        if ch == '\u{03c3}' {
            let previous = chars[..index].iter().rev().find(|ch| !is_combining(**ch));
            let next = chars[index + 1..].iter().find(|ch| !is_combining(**ch));
            if previous.is_some_and(|ch| ch.is_alphabetic())
                && !next.is_some_and(|ch| ch.is_alphabetic())
            {
                out.push('\u{03c2}');
                continue;
            }
        }
        out.push(ch);
    }
    out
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

fn read_session_file(root: &Path, id: &str) -> Result<Option<Record>, ()> {
    if !valid_session_id(id) {
        return Err(());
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
        Err(_) => return Err(()),
    };
    let metadata = file.metadata().map_err(|_| ())?;
    if !metadata.is_file() || metadata.len() == 0 || metadata.len() > MAX_SESSION_BYTES {
        return Err(());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        if metadata.mode() & 0o077 != 0 {
            return Err(());
        }
        #[cfg(target_os = "linux")]
        if metadata.uid() != nix::unistd::geteuid().as_raw() {
            return Err(());
        }
    }
    let mut bytes = Vec::new();
    file.take(MAX_SESSION_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    if bytes.len() as u64 > MAX_SESSION_BYTES {
        return Err(());
    }
    let raw = ordered_json::parse_js(&bytes).map_err(|_| ())?;
    let object = raw.as_object().ok_or(())?;
    let raw = Json::Object(object.to_vec());
    if raw.get("id").and_then(Json::as_str) != Some(id) {
        return Err(());
    }
    if !raw.get("principalHash").is_some_and(truthy) || !raw.get("source").is_some_and(truthy) {
        return Err(());
    }
    if let Some(items) = raw.get("events").and_then(Json::as_array) {
        let retained = items.len().saturating_sub(400);
        if items[retained..]
            .iter()
            .any(|item| matches!(item, Json::Null))
        {
            // normalizeSessionEventSemantics throws on a retained null event.
            return Err(());
        }
    }
    let source_is_cli = raw.get("source").and_then(Json::as_str) == Some("cli");
    let (title, title_units) = safe_title(raw.get("title")).ok_or(())?;
    let title_source = raw.get("titleSource");
    let default_or_manual = match title_source {
        Some(value) if truthy(value) => {
            matches!(value.as_str(), Some("default" | "manual"))
        }
        _ => {
            let lower = js_lowercase(&title);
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
    let name_raw = match raw.get("name") {
        Some(value) => js_string(Some(value), "").ok_or(())?,
        None => String::new(),
    };
    let normalized = normalize_agent_session_name(&name_raw);
    let name = if normalized.is_empty() {
        legacy_agent_session_name(id)
    } else {
        normalized
    };
    let cwd = raw.get("cwd").and_then(Json::as_text_lossy);
    let history_nonempty = raw
        .get("history")
        .and_then(Json::as_array)
        .is_some_and(|items| !items.is_empty());
    let updated_at = raw.get("updatedAt").and_then(Json::as_text_lossy);
    Ok(Some(Record {
        id: id.to_owned(),
        title,
        title_units,
        source_is_cli,
        history_nonempty,
        title_source_default_or_manual: default_or_manual,
        name,
        cwd,
        updated_at,
    }))
}

fn list_records() -> Result<Vec<Record>, ()> {
    let root = sessions_root().ok_or(())?;
    let entries = match fs::read_dir(&root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(_) => return Err(()),
    };
    let mut ids = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|_| ())?;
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
        // the remaining records; valid lone-surrogate strings stay in the record.
        if let Ok(Some(record)) = read_session_file(&root, &id) {
            records.push(record);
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
    js_lowercase(base) == js_lowercase(query)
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
        title_units: row.title_units.clone(),
    };
    let reference = clean_ref(ref_value);
    let query = js_lowercase(&reference);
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
        .filter(|row| js_lowercase(&row.name) == wanted_name)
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
            let id = js_lowercase(&row.id);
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
        .filter(|row| js_lowercase(&row.title) == query)
        .collect();
    if exact_title.len() == 1 {
        return Ok(card(exact_title[0]));
    }
    let title_prefix: Vec<&Record> = resumable
        .iter()
        .filter(|row| js_lowercase(&row.title).starts_with(&query))
        .collect();
    if title_prefix.len() == 1 {
        return Ok(card(title_prefix[0]));
    }
    let fuzzy_title: Vec<&Record> = resumable
        .iter()
        .filter(|row| js_lowercase(&row.title).contains(&query))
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

pub fn resolve_owner_ref(value: &str) -> Result<SessionCard, ()> {
    let records = list_records()?;
    choose_record(records, value)
}

/// Exposed for unit tests without touching the process environment.
#[cfg(test)]
pub(crate) fn choose_for_test(
    records: Vec<(String, String, Option<String>)>,
    value: &str,
) -> Result<(String, String), ()> {
    let records = records
        .into_iter()
        .map(|(id, title, updated_at)| {
            let (title, title_units) = safe_title(Some(&Json::String(title))).unwrap();
            Record {
                id,
                title,
                title_units,
                source_is_cli: false,
                history_nonempty: true,
                title_source_default_or_manual: false,
                name: "milo".to_owned(),
                cwd: None,
                updated_at,
            }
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
            safe_title(Some(&Json::String("a\n\tb".into()))).unwrap().0,
            "a b"
        );
        let long = "x".repeat(130);
        assert_eq!(
            safe_title(Some(&Json::String(long)))
                .unwrap()
                .0
                .chars()
                .count(),
            120
        );
        let mut astral = "x".repeat(119);
        astral.push('\u{1f600}');
        let (_, units) = safe_title(Some(&Json::String(astral))).unwrap();
        assert_eq!(units.len(), 120);
        assert_eq!(units[119], 0xd83d);
        assert_eq!(
            ordered_json::to_string(&Json::from_utf16_units(units)),
            format!("\"{}\\ud83d\"", "x".repeat(119))
        );
        assert_eq!(
            safe_title(Some(&Json::Array(vec![Json::string("Alpha")])))
                .unwrap()
                .0,
            "Alpha"
        );
        assert_eq!(
            js_string(Some(&Json::Object(Vec::new())), "").unwrap(),
            "[object Object]"
        );
        assert!(js_string(
            Some(&Json::Object(vec![(
                "toString".to_owned(),
                Json::string("x")
            )])),
            ""
        )
        .is_none());
        assert_eq!(
            clean_ref("-20260102_010203_abcdef01"),
            "20260102_010203_abcdef01"
        );
        assert_eq!(clean_ref("-other"), "-other");
        assert!(session_cwd_ref_match(
            Some("/tmp/\u{00dc}ber"),
            "\u{00fc}ber"
        ));
        assert!(session_cwd_ref_match(
            Some("/tmp/\u{039f}\u{03a3}"),
            "\u{03bf}\u{03c2}"
        ));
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
