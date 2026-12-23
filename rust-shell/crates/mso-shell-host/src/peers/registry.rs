use super::{Client, Failure, Result, INVALID_REPLY};
use serde::Deserialize;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Identity {
    authenticated: bool,
    device_id: Option<String>,
    role: Option<String>,
}

#[derive(Deserialize)]
struct Registry {
    agents: Vec<Agent>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Agent {
    id: String,
    alias: String,
    updated_at: String,
    card: Card,
    credential_profile_id: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Card {
    name: String,
    requires_authentication: bool,
}

#[derive(Deserialize)]
struct Profiles {
    credentials: Vec<Profile>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Profile {
    id: String,
    agent_id: String,
    kind: String,
    expires_at: Option<String>,
}

#[derive(Clone, PartialEq)]
pub(super) struct Peer {
    pub id: String,
    pub alias: String,
    pub(super) revision: String,
    pub(super) profile: Option<String>,
}

impl Peer {
    pub fn available(&self) -> bool {
        self.profile.is_some()
    }
}

impl Agent {
    fn valid(&self) -> bool {
        self.id.len() == 16 && self.id.bytes().all(|b| b.is_ascii_hexdigit())
            && (1..=64).contains(&self.alias.len())
            && self.alias.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()
                || matches!(b, b'-' | b'_' | b'.'))
            && (1..=64).contains(&self.updated_at.len())
    }

    fn matches(&self, id: &str) -> bool {
        self.id.eq_ignore_ascii_case(id) || self.alias.eq_ignore_ascii_case(id)
            || self.card.name.eq_ignore_ascii_case(id)
    }
}

impl Client<'_> {
    pub(super) fn owner(&self) -> Result<String> {
        let me: Identity = self.call("/api/auth/me", &[])?;
        if !me.authenticated {
            return Err(Failure(401, "session_required"));
        }
        if me.role.as_deref() != Some("owner") {
            return Err(Failure(403, "owner_role_required"));
        }
        me.device_id.filter(|id| (1..=256).contains(&id.len())).ok_or(INVALID_REPLY)
    }

    pub(super) fn registry(&self) -> Result<Vec<Peer>> {
        let Registry { agents } = self.call("/api/v1/a2a?action=list", &[])?;
        if agents.len() > 512 || agents.iter().any(|agent| !agent.valid()) {
            return Err(INVALID_REPLY);
        }
        let profiles = if agents.iter().any(|a| a.credential_profile_id.is_some()) {
            self.call::<Profiles>("/api/v1/a2a?action=credentials", &[])?.credentials
        } else {
            Vec::new()
        };
        let now = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|_| INVALID_REPLY)?.as_millis();
        Ok(agents.iter().map(|agent| {
            // The upstream resolver accepts id, alias or card name. Ambiguity must
            // not turn a confirmed recipient into a different registered peer.
            let profile = agent.credential_profile_id.as_ref().filter(|id| {
                agent.card.requires_authentication && (1..=128).contains(&id.len())
                    && agents.iter().filter(|a| a.matches(&agent.id)).count() == 1
                    && agents.iter().filter(|a| a.alias == agent.alias).count() == 1
                    && profiles.iter().any(|p| p.id == **id && p.agent_id == agent.id
                        && p.expires_at.as_deref().is_none_or(|ts| expiry(ts).is_some_and(|ms| ms > now))
                        && matches!(p.kind.as_str(), "bearer" | "api-key" | "oauth2"))
            }).cloned();
            Peer {
                id: agent.id.clone(),
                alias: agent.alias.clone(),
                revision: agent.updated_at.clone(),
                profile,
            }
        }).collect())
    }
}

// The profile store normalizes every expiry through Date.toISOString(). Reject
// malformed summaries here. The MSO client checks expiry again at transport time.
fn expiry(raw: &str) -> Option<u128> {
    let shape: String = raw.chars().map(|c| if c.is_ascii_digit() { '0' } else { c }).collect();
    if shape != "0000-00-00T00:00:00.000Z" {
        return None;
    }
    let read = |i, end| raw.get(i..end)?.parse::<u128>().ok();
    let (year, month, day) = (read(0, 4)?, read(5, 7)? as usize, read(8, 10)?);
    let (hour, min, sec, ms) = (read(11, 13)?, read(14, 16)?, read(17, 19)?, read(20, 23)?);
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let months = [31, if leap { 29 } else { 28 }, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    if year < 1970 || !(1..=12).contains(&month) || !(1..=months[month - 1]).contains(&day)
        || hour >= 24 || min >= 60 || sec >= 60
    {
        return None;
    }
    let days_through = |y: u128| 365 * y + y / 4 - y / 100 + y / 400;
    let days = days_through(year - 1) - days_through(1969)
        + months[..month - 1].iter().sum::<u128>() + day - 1;
    Some((((days * 24 + hour) * 60 + min) * 60 + sec) * 1000 + ms)
}

#[test]
fn checks_canonical_expiry_and_leap_days() {
    assert_eq!(expiry("1970-01-01T00:00:00.000Z"), Some(0));
    assert_eq!(expiry("2000-02-29T12:34:56.789Z"), Some(951827696789));
    assert_eq!(expiry("2100-02-29T00:00:00.000Z"), None);
    assert_eq!(expiry("invalid"), None);
}
