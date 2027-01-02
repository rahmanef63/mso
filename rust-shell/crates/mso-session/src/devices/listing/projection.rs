//! Explicit public fields only. No row flattening or generic store serialization.
use super::{Rows, Store};
use crate::devices::label;
use serde::{ser::SerializeMap, Serialize, Serializer};
use serde_json::{value::RawValue, Number, Value};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Approved {
    label: String,
    approved_at: Number,
    #[serde(skip_serializing_if = "Option::is_none")]
    sessions_revoked_at: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    last_seen: Option<Number>,
    role: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    role_revision: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Pending {
    label: String,
    first_seen: Number,
    last_seen: Number,
    ip: Box<RawValue>,
    attempts: i64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Policy {
    scope: &'static str,
    epoch: String,
    changed_at: Number,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Public {
    approved: Ordered<Approved>,
    pending: Ordered<Pending>,
    session_policy: Policy,
}

struct Ordered<T>(Vec<(String, T)>);

impl<T: Serialize> Serialize for Ordered<T> {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let mut map = serializer.serialize_map(Some(self.0.len()))?;
        for (id, row) in &self.0 {
            map.serialize_entry(id, row)?;
        }
        map.end()
    }
}

fn integer(n: f64) -> Option<i64> {
    (n.fract() == 0.0 && n.abs() <= 9_007_199_254_740_991.0).then_some(n as i64)
}

// Distinguish a missing or mistyped field from an ambiguous JS number.
fn time(value: Option<&Value>) -> Option<Option<Number>> {
    match value.and_then(Value::as_f64) {
        Some(n) if n.fract() == 0.0 => integer(n).map(|v| Some(Number::from(v))),
        Some(n) if n.abs() >= 1e-5 => Number::from_f64(n).map(Some),
        Some(_) => None,
        None => Some(None),
    }
}

// JS slice(0, 120) counts UTF-16 units. A cut inside an astral character
// leaves a high surrogate, which JSON.stringify writes as a Unicode escape.
fn truncated_ip(raw: &str) -> Option<Box<RawValue>> {
    let mut units = raw.encode_utf16().take(120).collect::<Vec<_>>();
    let high = if units.last().is_some_and(|c| (0xd800..=0xdbff).contains(c)) {
        units.pop()
    } else {
        None
    };
    let mut encoded = serde_json::to_string(&String::from_utf16(&units).ok()?).ok()?;
    if let Some(high) = high {
        encoded.pop();
        encoded.push_str(&format!("\\u{high:04x}\""));
    }
    RawValue::from_string(encoded).ok()
}

pub(super) fn public(
    store: &Store,
    ids: Vec<String>,
    requests: Rows,
    policy: Value,
    now: u64,
) -> Option<Vec<u8>> {
    let mut approved = Vec::new();
    for id in ids {
        let Some(device) = store.approved(&id) else {
            continue;
        };
        let row = device.row;
        let revision = row.get("roleRevision").and_then(Value::as_str).filter(|s| {
            s.len() == 36
                && s.bytes()
                    .all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9' | b'-'))
        });
        approved.push((
            id,
            Approved {
                label: device.label(),
                approved_at: time(row.get("approvedAt"))?.unwrap_or_else(|| Number::from(0)),
                sessions_revoked_at: time(row.get("sessionsRevokedAt"))?,
                last_seen: time(row.get("lastSeen"))?,
                role: device.role.as_str(),
                role_revision: revision.map(str::to_owned),
            },
        ));
    }
    let mut pending = Vec::new();
    for id in requests.ids {
        let Some(row) = requests.values.get(&id)?.as_object() else {
            continue;
        };
        let ip = row.get("ip").and_then(Value::as_str).unwrap_or("unknown");
        let attempts = row.get("attempts").and_then(Value::as_f64).unwrap_or(1.0);
        pending.push((
            id,
            Pending {
                label: label(row, "unknown device"),
                first_seen: time(row.get("firstSeen"))?.unwrap_or_else(|| Number::from(now)),
                last_seen: time(row.get("lastSeen"))?.unwrap_or_else(|| Number::from(now)),
                ip: truncated_ip(ip)?,
                attempts: integer(attempts.floor().max(1.0))?,
            },
        ));
    }
    let public = Public {
        approved: Ordered(approved),
        pending: Ordered(pending),
        session_policy: Policy {
            scope: super::super::COOKIE_SCOPE,
            epoch: store.epoch.clone(),
            changed_at: time(policy.get("changedAt"))??,
        },
    };
    serde_json::to_vec(&public).ok()
}
