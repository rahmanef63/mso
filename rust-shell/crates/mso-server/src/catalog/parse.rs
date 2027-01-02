//! Wire contract in lib/contracts/app-catalog.ts and connected-app-manifest.ts.
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

pub(super) const MAX_BYTES: usize = 32_768;
const MANAGED: &[&str] = &["hermes", "openclaw", "9router", "orca", "t3", "n8n"];

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Document {
    schema: String,
    #[serde(deserialize_with = "schema_version")]
    #[serde(rename = "schemaVersion")]
    _schema_version: u8,
    entries: Vec<Entry>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase", deny_unknown_fields)]
pub(super) enum Entry {
    Managed { id: String },
    Connected { manifest: Manifest },
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct Manifest {
    schema: String,
    #[serde(deserialize_with = "schema_version")]
    schema_version: u8,
    id: String,
    version: String,
    title: String,
    description: String,
    publisher: String,
    presentation: String,
}

// JSON.parse treats 1 and 1.0 alike. Render the version as the integer 1.
fn schema_version<'de, D: serde::Deserializer<'de>>(d: D) -> Result<u8, D::Error> {
    if f64::deserialize(d)? == 1.0 {
        Ok(1)
    } else {
        Err(serde::de::Error::custom("unsupported schema version"))
    }
}

fn decimal(s: &str) -> bool {
    !s.is_empty() && (s == "0" || !s.starts_with('0')) && s.bytes().all(|b| b.is_ascii_digit())
}

fn identifiers(s: &str, build: bool) -> bool {
    s.split('.').all(|v| {
        !v.is_empty()
            && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            && (build || decimal(v) || !v.bytes().all(|b| b.is_ascii_digit()))
    })
}

fn version(s: &str) -> bool {
    if s.len() > 128 {
        return false;
    }
    let (main, build) = s.split_once('+').map_or((s, None), |(a, b)| (a, Some(b)));
    let (core, pre) = main
        .split_once('-')
        .map_or((main, None), |(a, b)| (a, Some(b)));
    core.split('.').count() == 3
        && core.split('.').all(decimal)
        && pre.is_none_or(|p| identifiers(p, false))
        && build.is_none_or(|b| identifiers(b, true))
}

fn plain(value: &mut String, limit: usize, optional: bool) -> bool {
    if value.encode_utf16().count() > limit
        || value
            .bytes()
            .any(|b| b.is_ascii_control() || b == b'<' || b == b'>')
    {
        return false;
    }
    // JavaScript String.trim includes BOM and excludes NEXT LINE.
    *value = value
        .trim_matches(|c: char| c == '\u{feff}' || (c != '\u{85}' && c.is_whitespace()))
        .to_owned();
    optional || !value.is_empty()
}

pub(crate) fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 64
        && !id.starts_with('-')
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

impl Manifest {
    pub(crate) fn stored(value: &serde_json::Value) -> Option<Self> {
        value.as_object()?;
        let mut manifest: Self = serde_json::from_value(value.clone()).ok()?;
        manifest.validate().then_some(manifest)
    }

    fn validate(&mut self) -> bool {
        self.schema == "urn:mso:connected-app:v1"
            && valid_id(&self.id)
            && version(&self.version)
            && plain(&mut self.title, 120, false)
            && plain(&mut self.description, 240, true)
            && plain(&mut self.publisher, 120, false)
            && matches!(self.presentation.as_str(), "embed" | "tab")
    }
}

pub(super) fn parse(bytes: &[u8]) -> Option<Vec<Entry>> {
    if bytes.len() > MAX_BYTES {
        return None;
    }
    let bytes = bytes.strip_prefix(&[0xef, 0xbb, 0xbf]).unwrap_or(bytes);
    // Match JSON.parse's last-key semantics, including for repeated schema fields.
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    // Serde also accepts positional sequences for structs. Bun accepts only objects.
    for entry in value.as_object()?.get("entries")?.as_array()? {
        if entry
            .as_object()?
            .get("manifest")
            .is_some_and(|m| !m.is_object())
        {
            return None;
        }
    }
    let mut doc: Document = serde_json::from_value(value).ok()?;
    if doc.schema != "urn:manef:app-catalog:v1" || doc.entries.len() > 32 {
        return None;
    }
    let mut seen = HashSet::new();
    for entry in &mut doc.entries {
        let id = match entry {
            Entry::Managed { id } if MANAGED.contains(&id.as_str()) => id,
            Entry::Connected { manifest } => {
                if !manifest.validate() {
                    return None;
                }
                &manifest.id
            }
            _ => return None,
        };
        if !seen.insert(id.as_str()) {
            return None;
        }
    }
    Some(doc.entries)
}
