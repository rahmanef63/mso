//! The read side of `lib/auth/device-store-io.ts`: approved devices and the session policy.

use std::path::Path;

use serde_json::{Map, Value};

use crate::source::read_small_file;
use crate::token::Payload;

#[cfg(feature = "device-list")]
pub(crate) mod listing;

/// `configuredSessionCookieScope()`: cockpit sessions are always host-only.
pub const COOKIE_SCOPE: &str = "host";
const MAX_STORE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_LABEL_LEN: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Viewer,
    Operator,
    Owner,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Viewer => "viewer",
            Self::Operator => "operator",
            Self::Owner => "owner",
        }
    }

    /// `roleAtLeast` for the three fixed device roles.
    pub fn at_least(self, minimum: Self) -> bool {
        let rank = |role: Self| match role {
            Self::Viewer => 0,
            Self::Operator => 1,
            Self::Owner => 2,
        };
        rank(self) >= rank(minimum)
    }

    /// `storedDeviceRole`: a store older than roles means owner, anything unknown is a viewer.
    fn stored(value: Option<&Value>) -> Self {
        match value.map(Value::as_str) {
            None | Some(Some("owner")) => Self::Owner,
            Some(Some("operator")) => Self::Operator,
            Some(_) => Self::Viewer,
        }
    }
}

pub struct Store {
    approved: Map<String, Value>,
    /// The current generation of sessions. A cookie from an earlier one is refused.
    pub epoch: String,
}

impl Store {
    /// The error is why Bun has to answer: it would refuse this store or write to it.
    pub fn read(path: &Path) -> Result<Self, &'static str> {
        let text =
            read_small_file(path, MAX_STORE_BYTES).ok_or("the device store is not readable")?;
        let corrupt = "the device store is not valid";
        let Ok(Value::Object(mut store)) = serde_json::from_str(&text) else {
            return Err(corrupt);
        };
        if store
            .get("pending")
            .is_some_and(|pending| !pending.is_object())
        {
            return Err(corrupt);
        }
        let epoch = store.get("sessionPolicy").and_then(current_epoch);
        let epoch = epoch.ok_or("the device store has no current session policy")?;
        match store.remove("approved") {
            None => Ok(Self {
                approved: Map::new(),
                epoch,
            }),
            Some(Value::Object(approved)) => Ok(Self { approved, epoch }),
            Some(_) => Err(corrupt),
        }
    }

    pub fn approved(&self, id: &str) -> Option<Device<'_>> {
        // DEVICE_ID_RE: Bun drops a stored device whose id has another shape.
        let row = self
            .approved
            .get(id)
            .filter(|_| valid_id(id))?
            .as_object()?;
        Some(Device {
            row,
            role: Role::stored(row.get("role")),
        })
    }
}

fn valid_id(id: &str) -> bool {
    (16..=128).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
}

fn current_epoch(policy: &Value) -> Option<String> {
    let epoch = policy.get("epoch")?.as_str()?;
    let valid = policy.get("scope")?.as_str()? == COOKIE_SCOPE
        && (16..=128).contains(&epoch.encode_utf16().count())
        && policy.get("changedAt")?.as_f64()? >= 0.0;
    valid.then(|| epoch.to_owned())
}

pub struct Device<'a> {
    row: &'a Map<String, Value>,
    pub role: Role,
}

impl Device<'_> {
    /// `deviceSessionValid`: signed in after the approval and after the last sign-out.
    pub fn accepts(&self, session: &Payload) -> bool {
        self.accepts_time(session.issued_at)
    }

    /// The issued-at half of `deviceSessionValid`, for a checked session snapshot.
    pub fn accepts_time(&self, issued_at: f64) -> bool {
        let time = |key: &str| self.row.get(key).and_then(Value::as_f64);
        issued_at >= time("approvedAt").unwrap_or(0.0)
            && time("sessionsRevokedAt").is_none_or(|revoked| issued_at > revoked)
    }

    /// `sanitizeDeviceLabel(row.label, "approved device")`.
    pub fn label(&self) -> String {
        label(self.row, "approved device")
    }
}

fn label(row: &Map<String, Value>, fallback: &str) -> String {
    let raw = row.get("label").and_then(Value::as_str).unwrap_or_default();
    let kept: String = raw
        .chars()
        .map(|c| if c.is_ascii_control() { ' ' } else { c })
        .filter(|c| c.is_ascii_alphanumeric() || " _./:,+\u{b7}-".contains(*c))
        .collect();
    let words = kept
        .split(' ')
        .filter(|word| !word.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    let label: String = words
        .trim_start_matches('-')
        .trim()
        .chars()
        .take(MAX_LABEL_LEN)
        .collect();
    match label.trim() {
        "" => fallback.to_owned(),
        label => label.to_owned(),
    }
}
