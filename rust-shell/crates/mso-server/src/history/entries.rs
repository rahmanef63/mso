//! Bound the source lines before filtering. Never return an activity line verbatim.
use super::History;
use serde_json::Value;

pub(super) fn select(kind: History, query: &str, raw: &str) -> Option<Vec<u8>> {
    let activity = kind == History::Activity;
    let params: Vec<_> = form_urlencoded::parse(query.as_bytes()).collect();
    let get = |key: &str| {
        params
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_ref())
            .unwrap_or("")
    };
    let limit = get("limit").trim();
    // Let JS handle the uncommon Number() grammars.
    if limit.starts_with(['0', '+', '-']) && limit.contains(['x', 'X', 'b', 'B', 'o', 'O'])
        || limit.contains('\u{feff}')
    {
        return None;
    }
    let limit = match limit.parse::<f64>() {
        Ok(n) if n != 0.0 && n.is_finite() => n.clamp(1.0, 200.0) as usize,
        _ if limit.to_ascii_lowercase().contains("inf") => return None,
        _ if activity => 80,
        _ => 50,
    };
    let (prefix, actor) = (get("prefix"), get("actor"));
    let mut records = Vec::new();
    let mut matches = 0;
    for line in raw
        .split('\n')
        .rev()
        .filter(|l| !l.is_empty())
        .take(if activity { 800 } else { 500 })
    {
        let row = match serde_json::from_str::<Value>(line) {
            Ok(v) => v,
            // Ignore truncated/malformed JSONL, but leave deep nesting, numeric
            // range errors and JS surrogate escapes to the original reader.
            Err(e) if e.is_eof() => continue,
            Err(e)
                if e.is_syntax()
                    && !line.contains("\\u")
                    && line.matches(['[', '{']).take(128).count() < 128 =>
            {
                continue
            }
            Err(_) => return None,
        };
        if activity {
            if !row.get("id").is_some_and(Value::is_string) {
                continue;
            }
            records.push(project(&row)?);
        } else {
            if !row["action"]
                .as_str()
                .is_some_and(|a| a.starts_with(prefix))
            {
                continue;
            }
            matches += 1;
            if matches > 200 {
                break;
            }
            if !actor.is_empty()
                && (row["actor"].is_null() || !row["actor"].as_str()?.starts_with(actor))
            {
                continue;
            }
            records.push(audit_row(&row, line)?);
        }
        if records.len() == limit {
            break;
        }
    }
    Some(format!(r#"{{"entries":[{}]}}"#, records.join(",")).into_bytes())
}

// Keep the writer's order, including user-defined scalar metadata. The
// complete line has already been parsed. Do not include extra top-level keys.
fn audit_row(row: &Value, line: &str) -> Option<String> {
    #[derive(serde::Deserialize)]
    struct AuditMeta<'a> {
        #[serde(borrow)]
        meta: Option<&'a serde_json::value::RawValue>,
    }
    let keys = ["ts", "action", "actor", "ip", "target", "ok", "detail"];
    let object = row.as_object()?;
    if object
        .keys()
        .any(|k| k != "meta" && !keys.contains(&k.as_str()))
    {
        return None;
    }
    let mut fields: Vec<_> = keys
        .iter()
        .filter_map(|key| object.get(*key).map(|v| format!(r#""{key}":{v}"#)))
        .collect();
    if let Some(meta) = object.get("meta") {
        if !meta
            .as_object()?
            .values()
            .all(|v| v.is_string() || v.is_number() || v.is_boolean())
        {
            return None;
        }
        let raw = serde_json::from_str::<AuditMeta>(line).ok()?.meta?;
        fields.push(format!(r#""meta":{}"#, raw.get()));
    }
    Some(format!("{{{}}}", fields.join(",")))
}

// Only handle normalized writer timestamps. Other Date.parse inputs stay with Bun.
fn iso8601(s: &str) -> bool {
    if s.len() != 24 || !s.is_ascii() {
        return false;
    }
    let pattern = b"0000-00-00T00:00:00.000Z";
    for (byte, expected) in s.bytes().zip(pattern) {
        if (*expected == b'0' && !byte.is_ascii_digit()) || (*expected != b'0' && byte != *expected)
        {
            return false;
        }
    }
    let year = s[..4].parse::<u32>().unwrap_or(0);
    let leap = year.is_multiple_of(4) && (!year.is_multiple_of(100) || year.is_multiple_of(400));
    let days = match &s[5..7] {
        "02" if leap => "29",
        "02" => "28",
        "04" | "06" | "09" | "11" => "30",
        "01" | "03" | "05" | "07" | "08" | "10" | "12" => "31",
        _ => return false,
    };
    &s[8..10] != "00"
        && &s[8..10] <= days
        && &s[11..13] <= "23"
        && &s[14..16] <= "59"
        && &s[17..19] <= "59"
}

// Conservative subset where redactText and the opaque-ID filter cannot
// change a value. Delegate the whole request for all other activity metadata.
fn plain(text: &str, max: usize) -> bool {
    if text.len() > max
        || !text
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"./ _-".contains(&c))
    {
        return false;
    }
    let lower = text.to_ascii_lowercase();
    ![
        "bearer",
        "github_pat_",
        "gh",
        "sk-",
        "npm_",
        "xox",
        "akia",
        "eyj",
        "aiza",
        "glpat-",
    ]
    .iter()
    .any(|p| lower.contains(p))
        && !text
            .split(|c: char| !c.is_ascii_hexdigit())
            .any(|part| part.len() >= 48)
}

fn project(row: &Value) -> Option<String> {
    let id = row["id"].as_str()?;
    let tool = row["tool"].as_str()?;
    let valid = |s: &str, max| {
        !s.is_empty()
            && s.len() <= max
            && s.bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"_.:-".contains(&b))
    };
    if !valid(id, 180)
        || !valid(tool, 120)
        || !tool.as_bytes()[0].is_ascii_alphabetic()
        || !matches!(
            row["state"].as_str()?,
            "started" | "completed" | "failed" | "denied" | "rate_limited" | "invalid_args"
        )
        || !iso8601(row["ts"].as_str()?)
    {
        return None;
    }
    let mut fields = Vec::new();
    for key in [
        "id",
        "tool",
        "state",
        "ts",
        "actor",
        "scope",
        "workflowId",
        "workflowIntent",
        "workflowProject",
        "target",
        "detail",
        "durationMs",
    ] {
        let Some(value) = row.get(key) else { continue };
        match key {
            "id" | "tool" | "state" | "ts" => {}
            "scope" if value.is_null() || matches!(value.as_str()?, "read" | "write" | "exec") => {}
            "durationMs" if value.is_null() || value.as_u64()? <= 9_007_199_254_740_991 => {}
            "scope" | "durationMs" => return None,
            _ if value.is_null() || value == "" => continue,
            _ if plain(value.as_str()?, 180) => {}
            _ => return None,
        }
        fields.push(format!(r#""{key}":{value}"#));
    }
    Some(format!("{{{}}}", fields.join(",")))
}
