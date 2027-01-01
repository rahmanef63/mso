//! Keep the store writer's key order. Let Bun normalize documents that
//! need JavaScript object key ordering or Number conversion.
use serde_json::{value::RawValue, Value};

fn keys(value: &Value) -> Option<usize> {
    let mut count = 0;
    match value {
        Value::Array(items) => {
            for item in items {
                count += keys(item)?;
            }
        }
        Value::Object(fields) => {
            for (key, item) in fields {
                if key.parse::<u32>().is_ok() {
                    return None;
                }
                count += 1 + keys(item)?;
            }
        }
        _ => {}
    }
    Some(count)
}

fn canonical_number(token: &[u8]) -> bool {
    let Ok(s) = std::str::from_utf8(token) else {
        return false;
    };
    let Ok(n) = s.parse::<f64>() else {
        return false;
    };
    n.abs() <= 9_007_199_254_740_991.0
        && (n == 0.0 && s == "0" || n.abs() >= 1e-6 && n.to_string() == s)
}

pub(super) fn document(bytes: &[u8]) -> Option<Vec<u8>> {
    let text = String::from_utf8_lossy(bytes);
    let value = match serde_json::from_str::<Value>(&text) {
        Ok(v @ Value::Object(_)) => v,
        Err(_) if serde_json::from_str::<&RawValue>(&text).is_ok() => return None,
        _ => return Some(b"{}".to_vec()),
    };
    // JSON.parse discards earlier duplicate keys. Never echo such values.
    let mut remaining = keys(&value)?;
    let mut compact = Vec::with_capacity(text.len());
    let (mut quoted, mut escaped) = (false, false);
    let mut number = None;
    for (i, b) in text.bytes().enumerate() {
        if !quoted {
            match b {
                b':' => remaining = remaining.checked_sub(1)?,
                b'-' | b'0'..=b'9' if number.is_none() => number = Some(i),
                b',' | b']' | b'}' | b' ' | b'\n' | b'\r' | b'\t' => {
                    if let Some(start) = number.take() {
                        if !canonical_number(&text.as_bytes()[start..i]) {
                            return None;
                        }
                    }
                }
                _ => {}
            }
        }
        if escaped && matches!(b, b'u' | b'/') {
            return None;
        }
        if !escaped && b == b'"' {
            quoted = !quoted;
        }
        escaped = !escaped && b == b'\\';
        if quoted || !b.is_ascii_whitespace() {
            compact.push(b);
        }
    }
    (remaining == 0).then_some(compact)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delegates_js_specific_reserialization() {
        for text in [
            r#"{"x":1,"x":2}"#,
            r#"{"x": {"y":1, "y":2}}"#,
            r#"{"x":9007199254740993}"#,
            r#"{"x":1.00}"#,
            r#"{"x":"\uD800"}"#,
            r#"{"z":false,"1":true}"#,
        ] {
            assert_eq!(document(text.as_bytes()), None, "{text}");
        }
        let deep = format!("{{\"x\":{}0{}}}", "[".repeat(140), "]".repeat(140));
        assert_eq!(document(deep.as_bytes()), None);
    }
}
