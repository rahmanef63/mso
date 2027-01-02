//! A single immutable generation for both the owner check and public response.
//! No raw row, session secret or path is returned to the HTTP layer.
mod projection;
use super::{current_epoch, valid_id, Role, Store, MAX_STORE_BYTES};
use crate::{check_candidates, cookies, Check, SessionSource};
use serde::{de, Deserialize};
use serde_json::{Map, Value};
use std::{fmt, fs::OpenOptions, io::Read, path::Path};

pub enum DeviceList {
    Forbidden,
    Public(Vec<u8>),
}

// The ordinary serde_json map sorts keys. Retain insertion order locally
// without changing serialization in any other crate. Device IDs are too
// long to be JS array indices. Never normalize duplicate IDs into two rows.
#[derive(Default)]
struct Rows {
    ids: Vec<String>,
    values: Map<String, Value>,
}

impl<'de> Deserialize<'de> for Rows {
    fn deserialize<D: de::Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct Ordered;
        impl<'de> de::Visitor<'de> for Ordered {
            type Value = Rows;

            fn expecting(&self, f: &mut fmt::Formatter) -> fmt::Result {
                f.write_str("a device map")
            }

            fn visit_map<A: de::MapAccess<'de>>(self, mut map: A) -> Result<Rows, A::Error> {
                let mut rows = Rows::default();
                while let Some((id, row)) = map.next_entry::<String, Value>()? {
                    if !valid_id(&id) {
                        continue;
                    }
                    if rows.values.insert(id.clone(), row).is_some() {
                        return Err(de::Error::custom("duplicate device"));
                    }
                    rows.ids.push(id);
                }
                Ok(rows)
            }
        }
        deserializer.deserialize_map(Ordered)
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Snapshot {
    #[serde(default)]
    approved: Rows,
    #[serde(default)]
    pending: Rows,
    session_policy: Value,
}

fn read(path: &Path) -> Option<Snapshot> {
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    let file = options.open(path).ok()?;
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX_STORE_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > MAX_STORE_BYTES {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// None means ambiguous authority, a store needing Bun policy rotation,
/// or a value outside the supported wire format. Never initialize a store.
pub fn device_list(
    source: &SessionSource,
    host: &str,
    cookie: Option<&str>,
    clock: impl Fn() -> Option<u64>,
) -> Option<DeviceList> {
    let settings = source.load(Some(host)).ok()?;
    let snapshot = read(&settings.device_store)?;
    decide(snapshot, &settings.secret, cookie, clock()?)
}

/// A verified role is distinct from anonymous access. An ambiguous
/// store, signature or authority returns None, never an anonymous grant.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Access {
    Anonymous,
    SignedIn(Role),
}

/// Return only the current role. No device projection or identity escapes.
pub fn verified_access(
    source: &SessionSource,
    host: &str,
    cookie: Option<&str>,
    clock: impl Fn() -> Option<u64>,
) -> Option<Access> {
    let settings = source.load(Some(host)).ok()?;
    let mut snapshot = read(&settings.device_store)?;
    access(&mut snapshot, &settings.secret, cookie, clock()?).map(|(_, role)| role)
}

/// Preserve the boolean policy for reads which collapse both denials.
pub fn verified_owner(
    source: &SessionSource,
    host: &str,
    cookie: Option<&str>,
    clock: impl Fn() -> Option<u64>,
) -> Option<bool> {
    verified_access(source, host, cookie, clock).map(|role| role == Access::SignedIn(Role::Owner))
}

fn access(
    snapshot: &mut Snapshot,
    secret: &str,
    cookie: Option<&str>,
    now: u64,
) -> Option<(Store, Access)> {
    let epoch = current_epoch(&snapshot.session_policy)?;
    let store = Store {
        approved: std::mem::take(&mut snapshot.approved.values),
        epoch,
    };
    let mut candidates = cookies::session_candidates(cookie.unwrap_or_default())?;
    // verifySession rejects malformed token framing independently of the
    // secret. A plausible signature mismatch must still fail closed.
    candidates.retain(|s| {
        s.split_once('.').is_some_and(|(_, signature)| {
            signature.len() == 43
                && signature
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
        })
    });
    match check_candidates(&store, secret, candidates, now as f64) {
        Check::AskBun(_) => None,
        Check::SignedIn(user) => Some((store, Access::SignedIn(user.role))),
        Check::SignedOut => Some((store, Access::Anonymous)),
    }
}

fn decide(
    mut snapshot: Snapshot,
    secret: &str,
    cookie: Option<&str>,
    now: u64,
) -> Option<DeviceList> {
    let (store, role) = access(&mut snapshot, secret, cookie, now)?;
    if role != Access::SignedIn(Role::Owner) {
        return Some(DeviceList::Forbidden);
    }
    let body = projection::public(
        &store,
        snapshot.approved.ids,
        snapshot.pending,
        snapshot.session_policy,
        now,
    )?;
    Some(DeviceList::Public(body))
}

#[cfg(test)]
mod tests;
