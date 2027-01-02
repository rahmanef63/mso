//! `verifySession` in `lib/auth/session.ts`: `<base64url payload>.<base64url HMAC-SHA256>`.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use ring::hmac;
use serde_json::{Map, Value};

/// `MIN_SECRET_LEN`: a shorter signing key is forgeable, so Bun refuses every cookie.
pub const MIN_SECRET_LEN: usize = 32;

pub struct Payload {
    pub issued_at: f64,
    pub expires_at: f64,
    pub device_id: String,
    pub cookie_scope: String,
    pub cookie_epoch: String,
    /// The decoded JSON text exactly as signed. Shell app tickets spread this
    /// payload, so keeping the source preserves Bun's key order for the HMAC.
    pub json: String,
}

pub enum Verdict {
    Valid(Payload),
    /// Bun refuses this cookie as well.
    Refused,
    /// Bun may know better than this process.
    Unknown(&'static str),
}

pub fn verify(cookie: &str, secret: &str, now_ms: f64) -> Verdict {
    let (encoded, signature) = cookie.split_once('.').unwrap_or((cookie, ""));
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    // Bun compares the encoded text, so only the one canonical spelling is accepted. A cookie
    // with more or fewer than two parts fails here too: "." is not in the alphabet.
    let decoded = URL_SAFE_NO_PAD.decode(signature).unwrap_or_default();
    if hmac::verify(&key, encoded.as_bytes(), &decoded).is_err() {
        return Verdict::Unknown("the signature does not match");
    }
    let payload = URL_SAFE_NO_PAD.decode(encoded).ok();
    let payload = payload.and_then(|bytes| String::from_utf8(bytes).ok());
    let Some(json) = payload else {
        return Verdict::Unknown("a signed payload is unreadable");
    };
    let Ok(payload) = serde_json::from_str::<Value>(&json) else {
        return Verdict::Unknown("a signed payload is unreadable");
    };
    payload
        .as_object()
        .map_or(Verdict::Refused, |fields| accept(fields, now_ms, json))
}

/// `isSessionPayload` and the expiry test. Every later refusal follows a valid signature.
fn accept(fields: &Map<String, Value>, now_ms: f64, json: String) -> Verdict {
    let number = |key: &str| fields.get(key).and_then(Value::as_f64);
    let text = |key: &str, least: usize, most: usize| {
        let value = fields.get(key).and_then(Value::as_str)?;
        (least..=most)
            .contains(&value.encode_utf16().count())
            .then(|| value.to_owned())
    };
    let (Some(issued_at), Some(expires_at)) = (number("issued_at"), number("expires_at")) else {
        return Verdict::Refused;
    };
    let scope = text("cookie_scope", 1, 260);
    let (Some(cookie_scope), Some(cookie_epoch)) = (scope, text("cookie_epoch", 16, 128)) else {
        return Verdict::Refused;
    };
    if expires_at <= now_ms {
        return Verdict::Refused;
    }
    // Which capture sessions are still open is known only inside the Bun process.
    if fields.contains_key("ephemeral_viewer") {
        return Verdict::Unknown("a screen-capture session");
    }
    let device_id = fields
        .get("device_id")
        .and_then(Value::as_str)
        .unwrap_or_default();
    if device_id.is_empty() || is_ephemeral_viewer(device_id) {
        return Verdict::Refused;
    }
    Verdict::Valid(Payload {
        issued_at,
        expires_at,
        device_id: device_id.to_owned(),
        cookie_scope,
        cookie_epoch,
        json,
    })
}

/// `EPHEMERAL_VIEWER_ID_RE`: such an id without the flag is malformed.
fn is_ephemeral_viewer(device_id: &str) -> bool {
    device_id
        .strip_prefix("ephemeral-viewer-")
        .is_some_and(|rest| {
            (16..=64).contains(&rest.len())
                && rest.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
        })
}
