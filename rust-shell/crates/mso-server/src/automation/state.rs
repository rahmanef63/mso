//! Project the two files independently. The updater owns the last attempt.
//! Hand off to Bun when a value cannot be represented exactly.
use crate::{config::owner_home, prefs, reads::js_space};
use serde::Serialize;
use serde_json::Value;
use std::{env, path::PathBuf};

#[derive(Serialize)]
pub(super) struct Settings {
    pub auto: bool,
    channel: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Last {
    last_attempt_at: Option<i64>,
    last_result: Option<String>,
    consecutive_failures: i64,
    detail: Option<String>,
    channel: Option<String>,
}

fn safe_number(n: f64) -> Option<i64> {
    (n.fract() == 0. && n.abs() <= 9_007_199_254_740_991.).then_some(n as i64)
}

fn attempts(v: &Value) -> Option<i64> {
    let n = match v {
        Value::Bool(b) => return Some(i64::from(*b)),
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => {
            let s = s.trim_matches(js_space);
            if let Some((_, base)) = [("0x", 16), ("0o", 8), ("0b", 2)]
                .into_iter()
                .find(|(prefix, _)| s.to_ascii_lowercase().starts_with(prefix))
            {
                s[2..]
                    .chars()
                    .try_fold(0., |n, c| Some(n * base as f64 + c.to_digit(base)? as f64))
                    .unwrap_or_default()
            } else {
                s.parse().unwrap_or_default()
            }
        }
        Value::Null => 0.,
        // JavaScript Number(object) may involve array coercion or throw.
        _ => return None,
    };
    Some(safe_number(n).unwrap_or_default().max(0))
}

fn channel(v: &Value) -> Option<String> {
    v["channel"]
        .as_str()
        .filter(|s| matches!(*s, "stable" | "main"))
        .map(String::from)
}

fn project(p: &Value, v: &Value) -> Option<(Settings, Last)> {
    let updates = &p["updates"];
    let settings = Settings {
        auto: updates["auto"] == true,
        channel: channel(updates).unwrap_or_else(|| "main".into()),
    };
    let detail = match v["detail"].as_str() {
        Some(s) => Some(String::from_utf16(&s.encode_utf16().take(300).collect::<Vec<_>>()).ok()?),
        None => None,
    };
    let last = Last {
        last_attempt_at: v["lastAttemptAt"].as_f64().and_then(safe_number),
        last_result: v["lastResult"]
            .as_str()
            .filter(|s| matches!(*s, "ok" | "skipped" | "failed"))
            .map(String::from),
        consecutive_failures: attempts(&v["consecutiveFailures"])?,
        detail,
        channel: channel(v),
    };
    Some((settings, last))
}

pub(super) fn load() -> Option<(Settings, Last)> {
    let home = owner_home()?;
    let path = env::var_os("MSO_AUTO_UPDATE_STATE")
        .map(|s| s.into_string())
        .transpose()
        .ok()?;
    let path = path
        .as_deref()
        .map(|s| s.trim_matches(js_space))
        .filter(|s| !s.is_empty())
        .map_or_else(
            || PathBuf::from(home).join(".mso/auto-update-state.json"),
            PathBuf::from,
        );
    let prefs = serde_json::from_slice(&prefs::load()?).ok()?;
    let state = serde_json::from_slice(&prefs::load_object(path)?).ok()?;
    project(&prefs, &state)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn coercion_and_bounds() {
        for (input, expected) in [
            (json!(" 2e1 "), 20),
            (json!("0b11"), 3),
            (json!("-2"), 0),
            (json!("0x+3"), 0),
            (json!(true), 1),
            (json!(9007199254740992i64), 0),
        ] {
            assert_eq!(attempts(&input), Some(expected));
        }
        assert_eq!(attempts(&json!(["3"])), None);
        assert!(project(&Value::Null, &json!({"detail":"x".repeat(299)+"🌱"})).is_none());
    }
}
