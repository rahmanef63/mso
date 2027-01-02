//! `createShellAppCredential` for a ticket: spread the verified session payload in
//! JavaScript key order, then sign `<base64url payload>.<base64url HMAC-SHA256>`.
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ring::hmac;
use serde::de::{self, MapAccess, SeqAccess, Visitor};
use serde::{Deserialize, Deserializer};
use std::fmt;

const TICKET_TTL_MS: f64 = 60_000.0;

enum Ordered {
    Null,
    Bool(bool),
    Number(f64),
    String(String),
    Array(Vec<Ordered>),
    Object(Vec<(String, Ordered)>),
}

impl Ordered {
    fn write(&self, out: &mut String) {
        match self {
            Self::Null => out.push_str("null"),
            Self::Bool(value) => out.push_str(if *value { "true" } else { "false" }),
            Self::Number(value) => out.push_str(&number(*value)),
            Self::String(value) => out.push_str(&quoted(value)),
            Self::Array(items) => {
                out.push('[');
                for (index, item) in items.iter().enumerate() {
                    if index > 0 {
                        out.push(',');
                    }
                    item.write(out);
                }
                out.push(']');
            }
            Self::Object(entries) => {
                out.push('{');
                for (index, (key, value)) in entries.iter().enumerate() {
                    if index > 0 {
                        out.push(',');
                    }
                    out.push_str(&quoted(key));
                    out.push(':');
                    value.write(out);
                }
                out.push('}');
            }
        }
    }
}

fn quoted(value: &str) -> String {
    serde_json::to_string(value).unwrap_or_else(|_| "\"\"".into())
}

fn number(value: f64) -> String {
    if !value.is_finite() {
        return "null".into();
    }
    if value == 0.0 {
        return "0".into();
    }
    if value.fract() == 0.0 && value.abs() < 1e21 {
        return format!("{value:.0}");
    }
    serde_json::to_string(&value).unwrap_or_else(|_| "null".into())
}

impl<'de> Deserialize<'de> for Ordered {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Any;
        impl<'de> Visitor<'de> for Any {
            type Value = Ordered;

            fn expecting(&self, formatter: &mut fmt::Formatter) -> fmt::Result {
                formatter.write_str("a JSON value")
            }

            fn visit_bool<E: de::Error>(self, value: bool) -> Result<Ordered, E> {
                Ok(Ordered::Bool(value))
            }

            fn visit_i64<E: de::Error>(self, value: i64) -> Result<Ordered, E> {
                Ok(Ordered::Number(value as f64))
            }

            fn visit_u64<E: de::Error>(self, value: u64) -> Result<Ordered, E> {
                Ok(Ordered::Number(value as f64))
            }

            fn visit_f64<E: de::Error>(self, value: f64) -> Result<Ordered, E> {
                Ok(Ordered::Number(value))
            }

            fn visit_str<E: de::Error>(self, value: &str) -> Result<Ordered, E> {
                Ok(Ordered::String(value.to_owned()))
            }

            fn visit_string<E: de::Error>(self, value: String) -> Result<Ordered, E> {
                Ok(Ordered::String(value))
            }

            fn visit_unit<E: de::Error>(self) -> Result<Ordered, E> {
                Ok(Ordered::Null)
            }

            fn visit_none<E: de::Error>(self) -> Result<Ordered, E> {
                Ok(Ordered::Null)
            }

            fn visit_seq<A: SeqAccess<'de>>(self, mut seq: A) -> Result<Ordered, A::Error> {
                let mut items = Vec::new();
                while let Some(item) = seq.next_element::<Ordered>()? {
                    items.push(item);
                }
                Ok(Ordered::Array(items))
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Ordered, A::Error> {
                let mut entries: Vec<(String, Ordered)> = Vec::new();
                while let Some((key, value)) = map.next_entry::<String, Ordered>()? {
                    // JSON.parse updates a repeated key in its first position.
                    if let Some(existing) = entries.iter_mut().find(|(name, _)| *name == key) {
                        existing.1 = value;
                    } else {
                        entries.push((key, value));
                    }
                }
                Ok(Ordered::Object(entries))
            }
        }
        deserializer.deserialize_any(Any)
    }
}

fn numeric(value: &Ordered) -> Option<f64> {
    match value {
        Ordered::Number(number) if number.is_finite() => Some(*number),
        _ => None,
    }
}

pub(super) fn ticket(
    app_id: &str,
    origin: &str,
    payload_json: &str,
    secret: &str,
    now_ms: f64,
) -> Option<String> {
    if secret.len() < 32 || !now_ms.is_finite() {
        return None;
    }
    let value: Ordered = serde_json::from_str(payload_json).ok()?;
    let Ordered::Object(mut entries) = value else {
        return None;
    };
    let mut expires_at = None;
    let mut parent_index = None;
    let mut parent_expiry = None;
    for (index, (key, value)) in entries.iter().enumerate() {
        if key == "expires_at" {
            expires_at = numeric(value);
        } else if key == "parent_expires_at" {
            parent_index = Some(index);
            parent_expiry = match value {
                Ordered::Null => Some(None),
                _ => numeric(value).map(Some),
            };
        }
    }
    let expires_at = expires_at?;
    let parent_expiry = match parent_index {
        None => expires_at,
        Some(_) => parent_expiry?.unwrap_or(expires_at),
    };
    let next_expires = parent_expiry.min(now_ms + TICKET_TTL_MS);
    for (key, value) in entries.iter_mut() {
        if key == "expires_at" {
            *value = Ordered::Number(next_expires);
        } else if key == "parent_expires_at" {
            *value = Ordered::Number(parent_expiry);
        }
    }
    if parent_index.is_none() {
        entries.push(("parent_expires_at".into(), Ordered::Number(parent_expiry)));
    }
    let mut body = String::new();
    Ordered::Object(entries).write(&mut body);
    let encoded = URL_SAFE_NO_PAD.encode(body.as_bytes());
    let key = format!("shell-app:{app_id}:{origin}:ticket:{secret}");
    let key = hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    Some(format!("{encoded}.{signature}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn body(ticket: &str) -> String {
        let (encoded, _) = ticket.split_once('.').unwrap();
        String::from_utf8(URL_SAFE_NO_PAD.decode(encoded).unwrap()).unwrap()
    }

    #[test]
    fn spreads_the_session_then_appends_the_parent_expiry() {
        let session = r#"{"issued_at":1000,"expires_at":5000,"device_id":"d","cookie_scope":"host","cookie_epoch":"e"}"#;
        let secret = "fixture-session-secret-for-tests-0001";
        let ticket = ticket("app", "https://app.test", session, secret, 2000.0).unwrap();
        assert_eq!(
            body(&ticket),
            r#"{"issued_at":1000,"expires_at":5000,"device_id":"d","cookie_scope":"host","cookie_epoch":"e","parent_expires_at":5000}"#
        );
        let (encoded, signature) = ticket.split_once('.').unwrap();
        let key = "shell-app:app:https://app.test:ticket:fixture-session-secret-for-tests-0001";
        let key = hmac::Key::new(hmac::HMAC_SHA256, key.as_bytes());
        assert_eq!(
            signature,
            URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()))
        );
    }

    #[test]
    fn keeps_existing_order_and_shortens_to_the_ticket_lifetime() {
        let session = r#"{"issued_at":1000,"expires_at":90000,"device_id":"d","cookie_scope":"host","cookie_epoch":"e","parent_expires_at":80000,"extra":{"z":1,"a":2}}"#;
        let secret = "fixture-session-secret-for-tests-0001";
        let ticket = ticket("app", "https://app.test", session, secret, 2000.0).unwrap();
        assert_eq!(
            body(&ticket),
            r#"{"issued_at":1000,"expires_at":62000,"device_id":"d","cookie_scope":"host","cookie_epoch":"e","parent_expires_at":80000,"extra":{"z":1,"a":2}}"#
        );
    }

    #[test]
    fn repeats_last_value_and_refuses_missing_expiry_or_short_secret() {
        let session = r#"{"expires_at":1,"expires_at":2,"device_id":"d"}"#;
        let secret = "fixture-session-secret-for-tests-0001";
        let issued = ticket("app", "https://app.test", session, secret, 10.0).unwrap();
        assert_eq!(
            body(&issued),
            r#"{"expires_at":2,"device_id":"d","parent_expires_at":2}"#
        );
        assert!(ticket(
            "app",
            "https://app.test",
            r#"{"device_id":"d"}"#,
            secret,
            10.0
        )
        .is_none());
        assert!(ticket("app", "https://app.test", session, "short", 10.0).is_none());
    }
}
