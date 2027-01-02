//! A JSON value with JavaScript object and number semantics.
//!
//! `serde_json::Value` sorts object keys and keeps `1.0` distinct from `1`. Bun's
//! handlers spread stored JSON objects in insertion order and serialize JavaScript
//! numbers without a trailing `.0`. This small wrapper preserves insertion order,
//! replaces duplicate keys in place (as `JSON.parse` does) and keeps every number
//! as an `f64`.

use serde::de::{self, MapAccess, SeqAccess, Visitor};
use serde::ser::{SerializeMap, SerializeSeq};
use serde::{Deserialize, Deserializer, Serialize, Serializer};
use std::fmt;

#[derive(Clone, Debug, PartialEq)]
pub(crate) enum J {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr(Vec<J>),
    Obj(Vec<(String, J)>),
}

impl J {
    pub(crate) fn obj(entries: Vec<(&str, J)>) -> Self {
        Self::Obj(
            entries
                .into_iter()
                .map(|(key, value)| (key.to_owned(), value))
                .collect(),
        )
    }

    pub(crate) fn str(value: impl Into<String>) -> Self {
        Self::Str(value.into())
    }

    pub(crate) fn num(value: impl Into<f64>) -> Self {
        Self::Num(value.into())
    }

    pub(crate) fn as_obj(&self) -> Option<&[(String, J)]> {
        match self {
            Self::Obj(entries) => Some(entries),
            _ => None,
        }
    }

    pub(crate) fn as_obj_mut(&mut self) -> Option<&mut Vec<(String, J)>> {
        match self {
            Self::Obj(entries) => Some(entries),
            _ => None,
        }
    }

    pub(crate) fn as_str(&self) -> Option<&str> {
        match self {
            Self::Str(value) => Some(value),
            _ => None,
        }
    }

    pub(crate) fn as_f64(&self) -> Option<f64> {
        match self {
            Self::Num(value) => Some(*value),
            _ => None,
        }
    }

    pub(crate) fn truthy(&self) -> bool {
        match self {
            Self::Null => false,
            Self::Bool(value) => *value,
            Self::Num(value) => *value != 0.0 && !value.is_nan(),
            Self::Str(value) => !value.is_empty(),
            Self::Arr(_) | Self::Obj(_) => true,
        }
    }

    /// `value?.[key]`. A property read on `null` throws a TypeError in JavaScript.
    pub(crate) fn prop(&self, key: &str) -> Result<Option<&J>, ()> {
        match self {
            Self::Null => Err(()),
            Self::Obj(entries) => Ok(entries
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value)),
            _ => Ok(None),
        }
    }

    pub(crate) fn get(&self, key: &str) -> Option<&J> {
        match self {
            Self::Obj(entries) => entries
                .iter()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value),
            _ => None,
        }
    }

    pub(crate) fn get_mut(&mut self, key: &str) -> Option<&mut J> {
        match self {
            Self::Obj(entries) => entries
                .iter_mut()
                .find(|(name, _)| name == key)
                .map(|(_, value)| value),
            _ => None,
        }
    }

    pub(crate) fn get_str(&self, key: &str) -> Option<&str> {
        self.get(key).and_then(J::as_str)
    }

    pub(crate) fn set(&mut self, key: &str, value: J) {
        if let Some(entries) = self.as_obj_mut() {
            if let Some((_, slot)) = entries.iter_mut().find(|(name, _)| name == key) {
                *slot = value;
            } else {
                entries.push((key.to_owned(), value));
            }
        }
    }

    /// `Object.keys(value).length` for the value shapes a parsed JSON store can hold.
    pub(crate) fn key_count(&self) -> Result<usize, ()> {
        match self {
            Self::Null => Err(()),
            Self::Obj(entries) => Ok(entries.len()),
            Self::Arr(items) => Ok(items.len()),
            Self::Str(value) => Ok(value.encode_utf16().count()),
            Self::Bool(_) | Self::Num(_) => Ok(0),
        }
    }

    /// `Object.entries(value)` in insertion order.
    pub(crate) fn entries(&self) -> Result<Vec<(String, J)>, ()> {
        match self {
            Self::Null => Err(()),
            Self::Obj(entries) => Ok(entries.clone()),
            Self::Arr(items) => Ok(items
                .iter()
                .enumerate()
                .map(|(index, value)| (index.to_string(), value.clone()))
                .collect()),
            Self::Str(value) => Ok(value
                .chars()
                .enumerate()
                .map(|(index, ch)| (index.to_string(), J::Str(ch.to_string())))
                .collect()),
            Self::Bool(_) | Self::Num(_) => Ok(Vec::new()),
        }
    }

    pub(crate) fn values(&self) -> Result<Vec<J>, ()> {
        match self {
            Self::Null => Err(()),
            Self::Obj(entries) => Ok(entries.iter().map(|(_, value)| value.clone()).collect()),
            Self::Arr(items) => Ok(items.clone()),
            Self::Str(value) => Ok(value.chars().map(|ch| J::Str(ch.to_string())).collect()),
            Self::Bool(_) | Self::Num(_) => Ok(Vec::new()),
        }
    }

    pub(crate) fn strict_eq(&self, other: &J) -> bool {
        match (self, other) {
            (Self::Null, Self::Null) => true,
            (Self::Bool(a), Self::Bool(b)) => a == b,
            (Self::Num(a), Self::Num(b)) => a == b,
            (Self::Str(a), Self::Str(b)) => a == b,
            _ => false,
        }
    }
}

/// JavaScript String.prototype.trim whitespace.
pub(crate) fn js_trim(value: &str) -> &str {
    value.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

pub(crate) fn utf16_len(value: &str) -> usize {
    value.chars().map(|c| c.len_utf16()).sum()
}

pub(crate) fn safe_integer(value: f64) -> bool {
    value.is_finite() && value.fract() == 0.0 && value.abs() <= 9_007_199_254_740_991.0
}

pub(crate) fn integer(value: f64) -> bool {
    value.is_finite() && value.fract() == 0.0
}

impl Serialize for J {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        match self {
            Self::Null => serializer.serialize_unit(),
            Self::Bool(value) => serializer.serialize_bool(*value),
            Self::Num(value) => {
                if !value.is_finite() {
                    serializer.serialize_unit()
                } else if *value == 0.0 {
                    serializer.serialize_i64(0)
                } else if safe_integer(*value) {
                    serializer.serialize_i64(*value as i64)
                } else {
                    serializer.serialize_f64(*value)
                }
            }
            Self::Str(value) => serializer.serialize_str(value),
            Self::Arr(items) => {
                let mut seq = serializer.serialize_seq(Some(items.len()))?;
                for item in items {
                    seq.serialize_element(item)?;
                }
                seq.end()
            }
            Self::Obj(entries) => {
                let mut map = serializer.serialize_map(Some(entries.len()))?;
                for (key, value) in entries {
                    map.serialize_entry(key, value)?;
                }
                map.end()
            }
        }
    }
}

impl<'de> Deserialize<'de> for J {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct ValueVisitor;

        impl<'de> Visitor<'de> for ValueVisitor {
            type Value = J;

            fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
                formatter.write_str("a JSON value")
            }

            fn visit_bool<E: de::Error>(self, value: bool) -> Result<J, E> {
                Ok(J::Bool(value))
            }

            fn visit_i64<E: de::Error>(self, value: i64) -> Result<J, E> {
                Ok(J::Num(value as f64))
            }

            fn visit_u64<E: de::Error>(self, value: u64) -> Result<J, E> {
                Ok(J::Num(value as f64))
            }

            fn visit_f64<E: de::Error>(self, value: f64) -> Result<J, E> {
                Ok(J::Num(value))
            }

            fn visit_str<E: de::Error>(self, value: &str) -> Result<J, E> {
                Ok(J::Str(value.to_owned()))
            }

            fn visit_string<E: de::Error>(self, value: String) -> Result<J, E> {
                Ok(J::Str(value))
            }

            fn visit_unit<E: de::Error>(self) -> Result<J, E> {
                Ok(J::Null)
            }

            fn visit_none<E: de::Error>(self) -> Result<J, E> {
                Ok(J::Null)
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<J, A::Error> {
                let mut items = Vec::new();
                while let Some(item) = seq.next_element::<J>()? {
                    items.push(item);
                }
                Ok(J::Arr(items))
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<J, A::Error> {
                let mut entries: Vec<(String, J)> = Vec::new();
                while let Some(key) = map.next_key::<String>()? {
                    let value = map.next_value::<J>()?;
                    if let Some((_, slot)) = entries.iter_mut().find(|(name, _)| *name == key) {
                        *slot = value;
                    } else {
                        entries.push((key, value));
                    }
                }
                Ok(J::Obj(entries))
            }
        }

        deserializer.deserialize_any(ValueVisitor)
    }
}

pub(crate) fn parse(value: &[u8]) -> Result<J, serde_json::Error> {
    serde_json::from_slice::<J>(value)
}

pub(crate) fn to_string(value: &J) -> Option<String> {
    let mut bytes = Vec::new();
    let mut serializer = serde_json::Serializer::new(&mut bytes);
    value.serialize(&mut serializer).ok()?;
    String::from_utf8(bytes).ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_order_duplicates_and_javascript_numbers() {
        let value = parse(br#"{"b":1,"0":2,"a":1,"a":2,"n":1.00,"s":"\/"}"#).unwrap();
        assert_eq!(
            to_string(&value).unwrap(),
            r#"{"b":1,"0":2,"a":2,"n":1,"s":"/"}"#
        );
        assert_eq!(
            to_string(&parse(br#"{"n":9007199254740991}"#).unwrap()).unwrap(),
            r#"{"n":9007199254740991}"#
        );
        assert_eq!(
            to_string(&parse(br#"{"n":9007199254740993}"#).unwrap()).unwrap(),
            r#"{"n":9007199254740992.0}"#
        );
    }
}
