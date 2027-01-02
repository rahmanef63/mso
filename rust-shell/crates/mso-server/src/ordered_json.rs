//! Small ordered JSON model so ported handlers can reproduce `JSON.parse` +
//! `JSON.stringify` order and escaping without changing serde's map ordering.
//!
//! `parse` keeps strict UTF-8 strings and reports lone UTF-16 surrogates as
//! `Unsupported`; `parse_js` instead preserves those strings as `String16` so
//! JSON.stringify can emit the original `\ud83d` escapes.

#[derive(Clone, Debug, PartialEq)]
pub enum Json {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    String16(Vec<u16>),
    Array(Vec<Json>),
    Object(Vec<(String, Json)>),
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ParseError {
    Invalid,
    Unsupported,
}

impl Json {
    pub fn object(pairs: Vec<(&str, Json)>) -> Self {
        Self::Object(
            pairs
                .into_iter()
                .map(|(key, value)| (key.to_owned(), value))
                .collect(),
        )
    }

    pub fn string(value: impl Into<String>) -> Self {
        Self::String(value.into())
    }

    pub fn from_utf16_units(units: Vec<u16>) -> Self {
        match String::from_utf16(&units) {
            Ok(text) => Self::String(text),
            Err(_) => Self::String16(units),
        }
    }

    pub fn as_text_lossy(&self) -> Option<String> {
        match self {
            Self::String(value) => Some(value.clone()),
            Self::String16(units) => Some(String::from_utf16_lossy(units)),
            _ => None,
        }
    }

    pub fn as_object(&self) -> Option<&[(String, Json)]> {
        match self {
            Self::Object(pairs) => Some(pairs),
            _ => None,
        }
    }

    pub fn as_array(&self) -> Option<&[Json]> {
        match self {
            Self::Array(items) => Some(items),
            _ => None,
        }
    }

    pub fn as_str(&self) -> Option<&str> {
        match self {
            Self::String(value) => Some(value),
            _ => None,
        }
    }

    pub fn get(&self, key: &str) -> Option<&Json> {
        self.as_object()?
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value)
    }

    /// Own enumerable keys in ECMAScript property order: array indices first,
    /// ascending, then the remaining keys in insertion order.
    pub fn js_pairs(&self) -> Vec<&(String, Json)> {
        let Self::Object(pairs) = self else {
            return Vec::new();
        };
        let mut indices: Vec<(u32, &(String, Json))> = Vec::new();
        let mut rest: Vec<&(String, Json)> = Vec::new();
        for pair in pairs {
            match array_index(&pair.0) {
                Some(index) => indices.push((index, pair)),
                None => rest.push(pair),
            }
        }
        indices.sort_by_key(|(index, _)| *index);
        indices
            .into_iter()
            .map(|(_, pair)| pair)
            .chain(rest)
            .collect()
    }
}

fn array_index(key: &str) -> Option<u32> {
    if key.len() > 10 || key.is_empty() || !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if key.len() > 1 && key.starts_with('0') {
        return None;
    }
    let value = key.parse::<u32>().ok()?;
    (value < u32::MAX).then_some(value)
}

fn key_hash(key: &str) -> u64 {
    use std::hash::{Hash, Hasher};
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    key.hash(&mut hasher);
    hasher.finish()
}

pub fn parse(bytes: &[u8]) -> Result<Json, ParseError> {
    parse_with(bytes, false)
}

pub fn parse_js(bytes: &[u8]) -> Result<Json, ParseError> {
    parse_with(bytes, true)
}

fn parse_with(bytes: &[u8], allow_lone_surrogates: bool) -> Result<Json, ParseError> {
    let text = String::from_utf8_lossy(bytes);
    let mut parser = Parser {
        text: &text,
        at: 0,
        depth: 0,
        allow_lone_surrogates,
        max_depth: if allow_lone_surrogates { 1024 } else { 512 },
    };
    parser.skip();
    let value = parser.value()?;
    parser.skip();
    if parser.at != parser.text.len() {
        return Err(ParseError::Invalid);
    }
    Ok(value)
}

struct Parser<'a> {
    text: &'a str,
    at: usize,
    depth: usize,
    allow_lone_surrogates: bool,
    max_depth: usize,
}

impl Parser<'_> {
    fn bytes(&self) -> &[u8] {
        self.text.as_bytes()
    }

    fn skip(&mut self) {
        while let Some(b' ' | b'\t' | b'\n' | b'\r') = self.bytes().get(self.at) {
            self.at += 1;
        }
    }

    fn starts(&self, literal: &str) -> bool {
        self.text[self.at..].starts_with(literal)
    }

    fn value(&mut self) -> Result<Json, ParseError> {
        self.skip();
        let Some(byte) = self.bytes().get(self.at).copied() else {
            return Err(ParseError::Invalid);
        };
        match byte {
            b'n' if self.starts("null") => {
                self.at += 4;
                Ok(Json::Null)
            }
            b't' if self.starts("true") => {
                self.at += 4;
                Ok(Json::Bool(true))
            }
            b'f' if self.starts("false") => {
                self.at += 5;
                Ok(Json::Bool(false))
            }
            b'"' if self.allow_lone_surrogates => self.string_js(),
            b'"' => Ok(Json::String(self.string()?)),
            b'[' => self.array(),
            b'{' => self.object(),
            b'-' | b'0'..=b'9' => self.number(),
            _ => Err(ParseError::Invalid),
        }
    }

    fn enter(&mut self) -> Result<(), ParseError> {
        self.depth += 1;
        if self.depth > self.max_depth {
            return Err(ParseError::Unsupported);
        }
        Ok(())
    }

    fn array(&mut self) -> Result<Json, ParseError> {
        self.enter()?;
        self.at += 1;
        self.skip();
        let mut items = Vec::new();
        if self.bytes().get(self.at) == Some(&b']') {
            self.at += 1;
            self.depth -= 1;
            return Ok(Json::Array(items));
        }
        loop {
            items.push(self.value()?);
            self.skip();
            match self.bytes().get(self.at) {
                Some(b',') => {
                    self.at += 1;
                }
                Some(b']') => {
                    self.at += 1;
                    break;
                }
                _ => return Err(ParseError::Invalid),
            }
        }
        self.depth -= 1;
        Ok(Json::Array(items))
    }

    fn object(&mut self) -> Result<Json, ParseError> {
        self.enter()?;
        self.at += 1;
        self.skip();
        let mut pairs: Vec<(String, Json)> = Vec::new();
        let mut index: std::collections::HashMap<u64, Vec<usize>> =
            std::collections::HashMap::new();
        if self.bytes().get(self.at) == Some(&b'}') {
            self.at += 1;
            self.depth -= 1;
            return Ok(Json::Object(pairs));
        }
        loop {
            self.skip();
            if self.bytes().get(self.at) != Some(&b'"') {
                return Err(ParseError::Invalid);
            }
            let key = if self.allow_lone_surrogates {
                match self.string_js()? {
                    Json::String(key) => key,
                    Json::String16(units) => String::from_utf16_lossy(&units),
                    _ => return Err(ParseError::Invalid),
                }
            } else {
                self.string()?
            };
            self.skip();
            if self.bytes().get(self.at) != Some(&b':') {
                return Err(ParseError::Invalid);
            }
            self.at += 1;
            let value = self.value()?;
            // JSON.parse keeps the last duplicate value at the first key position.
            let hash = key_hash(&key);
            let existing = index.get(&hash).and_then(|bucket| {
                bucket
                    .iter()
                    .copied()
                    .find(|&position| pairs[position].0 == key)
            });
            if let Some(position) = existing {
                pairs[position].1 = value;
            } else {
                let position = pairs.len();
                pairs.push((key, value));
                index.entry(hash).or_default().push(position);
            }
            self.skip();
            match self.bytes().get(self.at) {
                Some(b',') => {
                    self.at += 1;
                }
                Some(b'}') => {
                    self.at += 1;
                    break;
                }
                _ => return Err(ParseError::Invalid),
            }
        }
        self.depth -= 1;
        Ok(Json::Object(pairs))
    }

    fn number(&mut self) -> Result<Json, ParseError> {
        let start = self.at;
        let bytes = self.bytes();
        let mut at = self.at;
        if bytes.get(at) == Some(&b'-') {
            at += 1;
        }
        match bytes.get(at) {
            Some(b'0') => at += 1,
            Some(b'1'..=b'9') => {
                at += 1;
                while matches!(bytes.get(at), Some(b'0'..=b'9')) {
                    at += 1;
                }
            }
            _ => return Err(ParseError::Invalid),
        }
        if bytes.get(at) == Some(&b'.') {
            at += 1;
            if !matches!(bytes.get(at), Some(b'0'..=b'9')) {
                return Err(ParseError::Invalid);
            }
            while matches!(bytes.get(at), Some(b'0'..=b'9')) {
                at += 1;
            }
        }
        if matches!(bytes.get(at), Some(b'e' | b'E')) {
            at += 1;
            if matches!(bytes.get(at), Some(b'+' | b'-')) {
                at += 1;
            }
            if !matches!(bytes.get(at), Some(b'0'..=b'9')) {
                return Err(ParseError::Invalid);
            }
            while matches!(bytes.get(at), Some(b'0'..=b'9')) {
                at += 1;
            }
        }
        let token = &self.text[start..at];
        let value = token.parse::<f64>().map_err(|_| ParseError::Unsupported)?;
        self.at = at;
        Ok(Json::Number(value))
    }

    fn string(&mut self) -> Result<String, ParseError> {
        if self.bytes().get(self.at) != Some(&b'"') {
            return Err(ParseError::Invalid);
        }
        self.at += 1;
        let mut out = String::new();
        loop {
            let Some(byte) = self.bytes().get(self.at).copied() else {
                return Err(ParseError::Invalid);
            };
            match byte {
                b'"' => {
                    self.at += 1;
                    return Ok(out);
                }
                b'\\' => {
                    self.at += 1;
                    let Some(escape) = self.bytes().get(self.at).copied() else {
                        return Err(ParseError::Invalid);
                    };
                    self.at += 1;
                    match escape {
                        b'"' => out.push('"'),
                        b'\\' => out.push('\\'),
                        b'/' => out.push('/'),
                        b'b' => out.push('\u{8}'),
                        b'f' => out.push('\u{c}'),
                        b'n' => out.push('\n'),
                        b'r' => out.push('\r'),
                        b't' => out.push('\t'),
                        b'u' => {
                            let unit = self.hex4()?;
                            let code = if (0xd800..=0xdbff).contains(&unit) {
                                if self.bytes().get(self.at..self.at + 2) != Some(b"\\u") {
                                    return Err(ParseError::Unsupported);
                                }
                                self.at += 2;
                                let low = self.hex4()?;
                                if !(0xdc00..=0xdfff).contains(&low) {
                                    return Err(ParseError::Unsupported);
                                }
                                0x10000 + (((unit as u32) - 0xd800) << 10) + ((low as u32) - 0xdc00)
                            } else if (0xdc00..=0xdfff).contains(&unit) {
                                return Err(ParseError::Unsupported);
                            } else {
                                unit as u32
                            };
                            let Some(ch) = char::from_u32(code) else {
                                return Err(ParseError::Unsupported);
                            };
                            out.push(ch);
                        }
                        _ => return Err(ParseError::Invalid),
                    }
                }
                0x00..=0x1f => return Err(ParseError::Invalid),
                _ => {
                    let Some(ch) = self.text[self.at..].chars().next() else {
                        return Err(ParseError::Invalid);
                    };
                    out.push(ch);
                    self.at += ch.len_utf8();
                }
            }
        }
    }

    fn string_js(&mut self) -> Result<Json, ParseError> {
        if self.bytes().get(self.at) != Some(&b'"') {
            return Err(ParseError::Invalid);
        }
        self.at += 1;
        let mut units: Vec<u16> = Vec::new();
        loop {
            let Some(byte) = self.bytes().get(self.at).copied() else {
                return Err(ParseError::Invalid);
            };
            match byte {
                b'"' => {
                    self.at += 1;
                    return Ok(Json::from_utf16_units(units));
                }
                b'\\' => {
                    self.at += 1;
                    let Some(escape) = self.bytes().get(self.at).copied() else {
                        return Err(ParseError::Invalid);
                    };
                    self.at += 1;
                    match escape {
                        b'"' => units.push(0x22),
                        b'\\' => units.push(0x5c),
                        b'/' => units.push(0x2f),
                        b'b' => units.push(0x08),
                        b'f' => units.push(0x0c),
                        b'n' => units.push(0x0a),
                        b'r' => units.push(0x0d),
                        b't' => units.push(0x09),
                        b'u' => units.push(self.hex4()?),
                        _ => return Err(ParseError::Invalid),
                    }
                }
                0x00..=0x1f => return Err(ParseError::Invalid),
                _ => {
                    let Some(ch) = self.text[self.at..].chars().next() else {
                        return Err(ParseError::Invalid);
                    };
                    let mut encoded = [0u16; 2];
                    units.extend_from_slice(ch.encode_utf16(&mut encoded));
                    self.at += ch.len_utf8();
                }
            }
        }
    }

    fn hex4(&mut self) -> Result<u16, ParseError> {
        let Some(slice) = self.text.get(self.at..self.at + 4) else {
            return Err(ParseError::Invalid);
        };
        if !slice.bytes().all(|b| b.is_ascii_hexdigit()) {
            return Err(ParseError::Invalid);
        }
        let value = u16::from_str_radix(slice, 16).map_err(|_| ParseError::Invalid)?;
        self.at += 4;
        Ok(value)
    }
}

pub fn to_string(value: &Json) -> String {
    let mut out = String::new();
    write_value(value, &mut out);
    out
}

pub fn to_bytes(value: &Json) -> Vec<u8> {
    to_string(value).into_bytes()
}

fn write_value(value: &Json, out: &mut String) {
    match value {
        Json::Null => out.push_str("null"),
        Json::Bool(true) => out.push_str("true"),
        Json::Bool(false) => out.push_str("false"),
        Json::Number(number) => out.push_str(&number_to_string(*number)),
        Json::String(text) => write_string(text, out),
        Json::String16(units) => write_string16(units, out),
        Json::Array(items) => {
            out.push('[');
            for (index, item) in items.iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_value(item, out);
            }
            out.push(']');
        }
        Json::Object(_) => {
            out.push('{');
            for (index, (key, item)) in value.js_pairs().into_iter().enumerate() {
                if index > 0 {
                    out.push(',');
                }
                write_string(key, out);
                out.push(':');
                write_value(item, out);
            }
            out.push('}');
        }
    }
}

fn write_json_char(ch: char, out: &mut String) {
    match ch {
        '"' => out.push_str("\\\""),
        '\\' => out.push_str("\\\\"),
        '\u{8}' => out.push_str("\\b"),
        '\u{c}' => out.push_str("\\f"),
        '\n' => out.push_str("\\n"),
        '\r' => out.push_str("\\r"),
        '\t' => out.push_str("\\t"),
        ch if (ch as u32) < 0x20 => {
            out.push_str(&format!("\\u{:04x}", ch as u32));
        }
        ch => out.push(ch),
    }
}

pub fn write_string(text: &str, out: &mut String) {
    out.push('"');
    for ch in text.chars() {
        write_json_char(ch, out);
    }
    out.push('"');
}

fn write_string16(units: &[u16], out: &mut String) {
    out.push('"');
    let mut at = 0;
    while at < units.len() {
        let unit = units[at];
        if (0xd800..=0xdbff).contains(&unit)
            && units
                .get(at + 1)
                .is_some_and(|low| (0xdc00..=0xdfff).contains(low))
        {
            let low = units[at + 1];
            let code = 0x10000 + (((unit as u32) - 0xd800) << 10) + ((low as u32) - 0xdc00);
            if let Some(ch) = char::from_u32(code) {
                write_json_char(ch, out);
            }
            at += 2;
            continue;
        }
        if (0xd800..=0xdfff).contains(&unit) {
            out.push_str(&format!("\\u{:04x}", unit));
        } else if let Some(ch) = char::from_u32(unit as u32) {
            write_json_char(ch, out);
        }
        at += 1;
    }
    out.push('"');
}

/// `JSON.stringify` for a finite number (non-finite become `null`).
pub fn number_to_string(number: f64) -> String {
    if !number.is_finite() {
        return "null".to_owned();
    }
    if number == 0.0 {
        return "0".to_owned();
    }
    let sign = if number < 0.0 { "-" } else { "" };
    let raw = format!("{}", number.abs());
    let (integer, fraction) = raw.split_once('.').unwrap_or((raw.as_str(), ""));
    let combined = format!("{integer}{fraction}");
    let Some(first) = combined.bytes().position(|b| b != b'0') else {
        return "0".to_owned();
    };
    let exponent = integer.len() as i32 - first as i32 - 1;
    let digits = combined[first..].trim_end_matches('0');
    let mut out = String::from(sign);
    if exponent <= -7 || exponent >= 21 {
        out.push(digits.as_bytes()[0] as char);
        let rest = &digits[1..];
        if !rest.is_empty() {
            out.push('.');
            out.push_str(rest);
        }
        out.push('e');
        out.push(if exponent >= 0 { '+' } else { '-' });
        out.push_str(&exponent.abs().to_string());
    } else if exponent < 0 {
        out.push_str("0.");
        for _ in 0..(-exponent - 1) {
            out.push('0');
        }
        out.push_str(digits);
    } else {
        let integer_len = (exponent + 1) as usize;
        if digits.len() <= integer_len {
            out.push_str(digits);
            for _ in 0..(integer_len - digits.len()) {
                out.push('0');
            }
        } else {
            out.push_str(&digits[..integer_len]);
            out.push('.');
            out.push_str(&digits[integer_len..]);
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_order_and_js_strings() {
        let value = parse(br#"{"b":1,"a":"x","b":2,"0":true,"b":3}"#).unwrap();
        assert_eq!(to_string(&value), r#"{"0":true,"b":3,"a":"x"}"#);
        let escaped = parse(br#"{"s":"caf\u00e9\/\u0001"}"#).unwrap();
        assert_eq!(to_string(&escaped), "{\"s\":\"caf\u{e9}/\\u0001\"}");
    }

    #[test]
    fn matches_js_number_formatting() {
        for (number, expected) in [
            (0.0, "0"),
            (-0.0, "0"),
            (1.5, "1.5"),
            (1000.0, "1000"),
            (1e20, "100000000000000000000"),
            (1e21, "1e+21"),
            (1e-6, "0.000001"),
            (1e-7, "1e-7"),
            (1.23e-8, "1.23e-8"),
            (-1.5e-7, "-1.5e-7"),
            (9007199254740992.0, "9007199254740992"),
        ] {
            assert_eq!(number_to_string(number), expected, "{number}");
        }
        assert_eq!(number_to_string(f64::INFINITY), "null");
    }

    #[test]
    fn rejects_invalid_and_defers_surrogates() {
        for bad in ["", "{", "[1,]", "{\"a\":1,}", "01", "\"\\x\""] {
            assert_eq!(parse(bad.as_bytes()), Err(ParseError::Invalid), "{bad}");
        }
        assert_eq!(parse(br#""\ud800""#), Err(ParseError::Unsupported));
        assert_eq!(
            parse(br#""\ud83d\ude00""#).unwrap(),
            Json::String("\u{1f600}".to_owned())
        );
        assert_eq!(to_string(&parse_js(br#""\ud83d""#).unwrap()), r#""\ud83d""#);
        assert_eq!(
            to_string(&parse_js(br#""\ud83d\ude00""#).unwrap()),
            "\"\u{1f600}\""
        );
        assert!(parse_js(br#"{"\ud83d":1}"#).is_ok());
    }
}
