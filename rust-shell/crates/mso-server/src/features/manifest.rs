//! The public projection in lib/contracts/modular-feature.ts. Never emit files.
use mso_session::Role;
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Summary {
    pub id: String,
    version: String,
    title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    slug: Option<String>,
    min_role: String,
    pub entry: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    default_size: Option<Size>,
    integrity: String,
    updated_at: String,
    #[serde(skip)]
    pub needs_bun: bool,
}

#[derive(Serialize)]
struct Size {
    w: u32,
    h: u32,
}

pub(super) fn trim(s: &str) -> &str {
    s.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

pub(super) fn id(s: &str) -> bool {
    (2..=41).contains(&s.len())
        && s.as_bytes()[0].is_ascii_lowercase()
        && s.bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
}

fn version(s: &str) -> bool {
    let core = match s.split_once('-') {
        Some((core, suffix))
            if !suffix.is_empty()
                && suffix.bytes().all(|b| {
                    b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'.' || b == b'-'
                }) =>
        {
            core
        }
        Some(_) => return false,
        None => s,
    };
    core.split('.').count() == 3
        && core
            .split('.')
            .all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()))
}

fn digest(s: &str) -> bool {
    s.strip_prefix("sha256-").is_some_and(|hex| {
        hex.len() == 64
            && hex
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    })
}

pub(super) fn relative(path: &str) -> bool {
    !path.contains(['\\', '\0']) && path.split('/').all(|s| !matches!(s, "" | "." | ".."))
}

fn size(value: &Value) -> Option<Size> {
    let (w, h) = (value["w"].as_f64()?, value["h"].as_f64()?);
    (w >= 320.0 && h >= 240.0).then(|| Size {
        w: w.round().min(2000.0) as u32,
        h: h.round().min(1400.0) as u32,
    })
}

pub(super) fn project(m: &Value, dir: &str, role: Role) -> Option<Summary> {
    let minimum = m["minRole"].as_str().unwrap_or("owner");
    match minimum {
        "viewer" => (),
        "operator" if role != Role::Viewer => (),
        "owner" if role == Role::Owner => (),
        _ => return None,
    }
    let title = m["title"].as_str()?;
    let semver = m["version"].as_str()?;
    let entry = m["entry"].as_str()?;
    let integrity = m["integrity"].as_str()?;
    if m["schemaVersion"].as_f64()? != 1.0
        || m["id"].as_str()? != dir
        || !id(dir)
        || trim(title).is_empty()
        || title.encode_utf16().count() > 60
        || !version(semver)
        || !relative(entry)
        || !digest(integrity)
    {
        return None;
    }
    if let Some(files) = m.get("files") {
        let map = files.as_object()?;
        if map.len() > 500 || map.get(entry)?.as_str()? != integrity {
            return None;
        }
        for (name, hash) in map {
            if matches!(name.as_str(), "__proto__" | "constructor" | "prototype")
                || !relative(name)
                || !digest(hash.as_str()?)
            {
                return None;
            }
        }
    }
    let description = m["description"]
        .as_str()
        .map(|s| String::from_utf16(&s.encode_utf16().take(240).collect::<Vec<_>>()));
    // JS supplies the current timestamp when omitted. Delegate timestamps
    // and truncated surrogate pairs so the response stays byte-compatible.
    let updated_at = m["updatedAt"].as_str().unwrap_or_default().to_owned();
    let needs_bun = updated_at.is_empty() || matches!(description, Some(Err(_)));
    Some(Summary {
        id: dir.into(),
        version: semver.into(),
        title: trim(title).into(),
        description: description.and_then(Result::ok),
        slug: m["slug"].as_str().filter(|s| id(s)).map(String::from),
        min_role: minimum.into(),
        entry: entry.into(),
        default_size: size(&m["defaultSize"]),
        integrity: integrity.into(),
        updated_at,
        needs_bun,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rejects_unsafe_paths_and_unrecognized_roles() {
        for s in ["", ".", "..", "../a", "a//b", "/x", "a\\b", "a/./b", "a\0b"] {
            assert!(!relative(s));
        }
        let mut m = serde_json::json!({"id":"ab","version":"1.2.3","title":" X ","schemaVersion":1,
            "entry":"index","integrity":format!("sha256-{}", "a".repeat(64))});
        assert!(project(&m, "ab", Role::Operator).is_none());
        assert_eq!(project(&m, "ab", Role::Owner).unwrap().title, "X");
        m["minRole"] = "admin".into();
        assert!(project(&m, "ab", Role::Owner).is_none());
    }
}
