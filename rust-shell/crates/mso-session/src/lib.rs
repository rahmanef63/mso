//! The read-only half of the cockpit session check, ported from `lib/auth/`, and
//! `GET /api/auth/me` on top of it.
//!
//! Bun still signs sessions, writes the device store and keeps screen-capture sessions in
//! its own memory. So the check has a third answer besides signed in and signed out: ask
//! Bun. Rust answers when there is no session cookie, or when the signature matches: that
//! is what proves that this process and Bun hold the same secret. Every other cookie goes to
//! Bun, so a wrong or missing secret here can never sign anyone out.
//!
//! Nothing here writes, logs a cookie, or puts a secret in an error or `Debug` output.

mod cookies;
mod devices;
mod source;
mod token;

use mso_shell_core::ownership::AUTH_ME;
use mso_shell_core::proxy::{ForwardRequest, ProxyResponse};

#[cfg(feature = "device-list")]
pub use devices::listing::{device_list, verified_access, verified_owner, Access, DeviceList};
pub use devices::Role;
pub use source::SessionSource;

/// What the cookies of one request amount to.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Check {
    SignedIn(SignedIn),
    SignedOut,
    /// Only Bun can tell. The reason is a fixed text, never request or store data.
    AskBun(&'static str),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct SignedIn {
    pub device_id: String,
    pub device_label: String,
    pub role: Role,
}

/// The verified owner session text and the signing secret for an isolated app ticket.
/// `Debug` redacts both fields: the secret must not reach a log line.
#[derive(Clone)]
pub struct OwnerPayload {
    payload: String,
    secret: String,
}

impl OwnerPayload {
    pub fn payload_json(&self) -> &str {
        &self.payload
    }

    pub fn secret(&self) -> &str {
        &self.secret
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OwnerCheck {
    Owner(OwnerPayload),
    Denied,
    AskBun(&'static str),
}

impl PartialEq for OwnerPayload {
    fn eq(&self, other: &Self) -> bool {
        self.payload == other.payload && self.secret == other.secret
    }
}

impl Eq for OwnerPayload {}

impl std::fmt::Debug for OwnerPayload {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("OwnerPayload(<redacted>)")
    }
}

/// The verified signed session text, its role and the signing secret for a
/// role-gated ticket. `Debug` redacts the payload and secret.
#[derive(Clone)]
pub struct SessionProof {
    payload: String,
    secret: String,
    role: Role,
}

impl SessionProof {
    pub fn payload_json(&self) -> &str {
        &self.payload
    }

    pub fn secret(&self) -> &str {
        &self.secret
    }

    pub fn role(&self) -> Role {
        self.role
    }
}

impl PartialEq for SessionProof {
    fn eq(&self, other: &Self) -> bool {
        self.payload == other.payload && self.secret == other.secret && self.role == other.role
    }
}

impl Eq for SessionProof {}

impl std::fmt::Debug for SessionProof {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("SessionProof(<redacted>)")
    }
}

/// `getSessionContext` plus a minimum-role gate while keeping the verified payload.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SessionProofCheck {
    Allowed(SessionProof),
    Denied,
    /// Only Bun can tell. The reason is a fixed text, never request or store data.
    AskBun(&'static str),
}

/// The verified session fields needed by a live owner re-check. No secret is stored.
#[derive(Debug, Clone, PartialEq)]
pub struct SessionSnapshot {
    issued_at: f64,
    expires_at: f64,
    device_id: String,
    cookie_scope: String,
    cookie_epoch: String,
}

impl SessionSnapshot {
    pub fn device_id(&self) -> &str {
        &self.device_id
    }
}

/// `getSessionContext`, keeping the signed-in role and payload distinct from anonymous.
#[derive(Debug, Clone, PartialEq)]
pub enum SessionLookup {
    Anonymous,
    SignedIn {
        role: Role,
        session: SessionSnapshot,
    },
    /// Only Bun can tell. The reason is a fixed text, never request or store data.
    AskBun(&'static str),
}

/// Resolve the first acceptable session cookie without caching any authorization claim.
pub fn lookup(
    source: &SessionSource,
    host: Option<&str>,
    cookie: Option<&str>,
    now_ms: f64,
) -> SessionLookup {
    let settings = match source.load(host) {
        Ok(settings) => settings,
        Err(reason) => return SessionLookup::AskBun(reason),
    };
    let store = match devices::Store::read(&settings.device_store) {
        Ok(store) => store,
        Err(reason) => return SessionLookup::AskBun(reason),
    };
    let Some(candidates) = cookies::session_candidates(cookie.unwrap_or_default()) else {
        return SessionLookup::AskBun("a cookie is not plain ASCII");
    };
    for candidate in candidates {
        let payload = match token::verify(&candidate, &settings.secret, now_ms) {
            token::Verdict::Valid(payload) => payload,
            token::Verdict::Refused => continue,
            token::Verdict::Unknown(reason) => return SessionLookup::AskBun(reason),
        };
        if payload.cookie_scope != devices::COOKIE_SCOPE || payload.cookie_epoch != store.epoch {
            continue;
        }
        let Some(device) = store.approved(&payload.device_id) else {
            continue;
        };
        if !device.accepts(&payload) {
            continue;
        }
        return SessionLookup::SignedIn {
            role: device.role,
            session: SessionSnapshot {
                issued_at: payload.issued_at,
                expires_at: payload.expires_at,
                device_id: payload.device_id,
                cookie_scope: payload.cookie_scope,
                cookie_epoch: payload.cookie_epoch,
            },
        };
    }
    SessionLookup::Anonymous
}

/// `liveSessionAuthorized(session, "owner")` for one already verified snapshot.
/// `Err` means only Bun can decide because the store or policy is ambiguous.
pub fn live_owner(
    source: &SessionSource,
    host: Option<&str>,
    session: &SessionSnapshot,
    now_ms: f64,
) -> Result<bool, &'static str> {
    let settings = source.load(host)?;
    let store = devices::Store::read(&settings.device_store)?;
    if !session.issued_at.is_finite()
        || !session.expires_at.is_finite()
        || session.expires_at <= now_ms
        || session.cookie_scope != devices::COOKIE_SCOPE
        || session.cookie_epoch != store.epoch
    {
        return Ok(false);
    }
    let Some(device) = store.approved(&session.device_id) else {
        return Ok(false);
    };
    Ok(device.role == Role::Owner && device.accepts_time(session.issued_at))
}

/// `getSessionContext` in `lib/auth/require-session.ts`: the first acceptable cookie wins,
/// `__Host-session` before `session`.
pub fn check(
    source: &SessionSource,
    host: Option<&str>,
    cookie: Option<&str>,
    now_ms: f64,
) -> Check {
    let settings = match source.load(host) {
        Ok(settings) => settings,
        Err(reason) => return Check::AskBun(reason),
    };
    // Bun reads the store before it looks at a cookie, and creates the session policy when
    // there is none. A store it would refuse or change is therefore left to it.
    let store = match devices::Store::read(&settings.device_store) {
        Ok(store) => store,
        Err(reason) => return Check::AskBun(reason),
    };
    let Some(candidates) = cookies::session_candidates(cookie.unwrap_or_default()) else {
        return Check::AskBun("a cookie is not plain ASCII");
    };
    check_candidates(&store, &settings.secret, candidates, now_ms)
}

fn check_candidates(
    store: &devices::Store,
    secret: &str,
    candidates: Vec<String>,
    now_ms: f64,
) -> Check {
    for candidate in candidates {
        let payload = match token::verify(&candidate, secret, now_ms) {
            token::Verdict::Valid(payload) => payload,
            token::Verdict::Refused => continue,
            token::Verdict::Unknown(reason) => return Check::AskBun(reason),
        };
        if payload.cookie_scope != devices::COOKIE_SCOPE || payload.cookie_epoch != store.epoch {
            continue;
        }
        let Some(device) = store.approved(&payload.device_id) else {
            continue;
        };
        if !device.accepts(&payload) {
            continue;
        }
        return Check::SignedIn(SignedIn {
            device_label: device.label(),
            role: device.role,
            device_id: payload.device_id,
        });
    }
    Check::SignedOut
}

/// `getSessionContext` for an owner-only consumer that also needs the signed payload.
/// The first acceptable cookie decides; a non-owner stops the search just as it does there.
pub fn owner_payload(
    source: &SessionSource,
    host: Option<&str>,
    cookie: Option<&str>,
    now_ms: f64,
) -> OwnerCheck {
    let settings = match source.load(host) {
        Ok(settings) => settings,
        Err(reason) => return OwnerCheck::AskBun(reason),
    };
    let store = match devices::Store::read(&settings.device_store) {
        Ok(store) => store,
        Err(reason) => return OwnerCheck::AskBun(reason),
    };
    let Some(candidates) = cookies::session_candidates(cookie.unwrap_or_default()) else {
        return OwnerCheck::AskBun("a cookie is not plain ASCII");
    };
    for candidate in candidates {
        let payload = match token::verify(&candidate, &settings.secret, now_ms) {
            token::Verdict::Valid(payload) => payload,
            token::Verdict::Refused => continue,
            token::Verdict::Unknown(reason) => return OwnerCheck::AskBun(reason),
        };
        if payload.cookie_scope != devices::COOKIE_SCOPE || payload.cookie_epoch != store.epoch {
            continue;
        }
        let Some(device) = store.approved(&payload.device_id) else {
            continue;
        };
        if !device.accepts(&payload) {
            continue;
        }
        if device.role != Role::Owner {
            return OwnerCheck::Denied;
        }
        return OwnerCheck::Owner(OwnerPayload {
            payload: payload.json,
            secret: settings.secret,
        });
    }
    OwnerCheck::Denied
}

/// `getSessionContext` for a role-gated consumer that also needs the verified signed
/// payload: the first acceptable cookie decides, then its role is checked. Existing
/// callers keep using `check`, `lookup` and `owner_payload` unchanged.
pub fn session_proof(
    source: &SessionSource,
    host: Option<&str>,
    cookie: Option<&str>,
    now_ms: f64,
    minimum: Role,
) -> SessionProofCheck {
    let settings = match source.load(host) {
        Ok(settings) => settings,
        Err(reason) => return SessionProofCheck::AskBun(reason),
    };
    let store = match devices::Store::read(&settings.device_store) {
        Ok(store) => store,
        Err(reason) => return SessionProofCheck::AskBun(reason),
    };
    let Some(candidates) = cookies::session_candidates(cookie.unwrap_or_default()) else {
        return SessionProofCheck::AskBun("a cookie is not plain ASCII");
    };
    for candidate in candidates {
        let payload = match token::verify(&candidate, &settings.secret, now_ms) {
            token::Verdict::Valid(payload) => payload,
            token::Verdict::Refused => continue,
            token::Verdict::Unknown(reason) => return SessionProofCheck::AskBun(reason),
        };
        if payload.cookie_scope != devices::COOKIE_SCOPE || payload.cookie_epoch != store.epoch {
            continue;
        }
        let Some(device) = store.approved(&payload.device_id) else {
            continue;
        };
        if !device.accepts(&payload) {
            continue;
        }
        if !device.role.at_least(minimum) {
            return SessionProofCheck::Denied;
        }
        return SessionProofCheck::Allowed(SessionProof {
            payload: payload.json,
            secret: settings.secret,
            role: device.role,
        });
    }
    SessionProofCheck::Denied
}

/// Answers `GET /api/auth/me`, or `None` when the request has to go to Bun.
pub fn respond(source: &SessionSource, request: &ForwardRequest<'_>) -> Option<ProxyResponse> {
    let path = request.target.split('?').next();
    if request.method != "GET" || path != Some(AUTH_ME) || !request.body.is_empty() {
        return None;
    }
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .ok()?;
    let body = match check(source, request.host, request.cookie, now.as_millis() as f64) {
        Check::SignedIn(user) => format!(
            r#"{{"authenticated":true,"deviceId":{},"deviceLabel":{},"role":"{}"}}"#,
            serde_json::Value::from(user.device_id),
            serde_json::Value::from(user.device_label),
            user.role.as_str(),
        ),
        Check::SignedOut => {
            r#"{"authenticated":false,"deviceId":null,"deviceLabel":null,"role":null}"#.into()
        }
        Check::AskBun(_) => return None,
    };
    Some(ProxyResponse {
        status: 200,
        content_type: "application/json".into(),
        extra_headers: vec![
            ("X-MSO-Native-Handler".into(), "session".into()),
            ("Cache-Control".into(), "no-store".into()),
        ],
        body: body.into_bytes(),
    })
}
