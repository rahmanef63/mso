use super::{registry::Peer, reply::Receipt, Action, Client, Failure, Result, STALE, UNAVAILABLE};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const CONSENT_WINDOW: Duration = Duration::from_secs(300);
const RECEIPT_WINDOW: Duration = Duration::from_secs(1800);
const MAX_GRANTS: usize = 1024;

#[derive(Default)]
pub(super) struct Grants(Mutex<HashMap<String, Arc<Mutex<Grant>>>>);

struct Grant {
    owner: String,
    peer: Peer,
    deadline: Instant,
    used: Option<(String, Result<Receipt>)>,
}

impl Grant {
    fn allows(&self, now: Instant, owner: &str, peer: &Peer) -> bool {
        self.deadline > now && self.owner == owner && &self.peer == peer
    }
}

impl Grants {
    pub fn list(&self, owner: &str, peers: Vec<Peer>) -> Result<Value> {
        let mut grants = self.0.lock().map_err(|_| UNAVAILABLE)?;
        let now = Instant::now();
        grants.retain(|_, entry| entry.try_lock().map(|g| g.deadline > now).unwrap_or(true));
        if grants.len() + peers.iter().filter(|p| p.available()).count() > MAX_GRANTS {
            return Err(Failure(429, "peer_grant_limit"));
        }
        let mut rows = Vec::new();
        for peer in peers {
            let mut row = json!({"id": peer.id, "alias": peer.alias, "available": peer.available()});
            if peer.available() {
                let mut bytes = [0u8; 16];
                getrandom::getrandom(&mut bytes).map_err(|_| UNAVAILABLE)?;
                let key = format!("{:032x}", u128::from_be_bytes(bytes));
                if grants.contains_key(&key) {
                    return Err(UNAVAILABLE);
                }
                row["grant"] = json!(key);
                let grant = Grant {
                    owner: owner.to_owned(),
                    peer,
                    deadline: now + CONSENT_WINDOW,
                    used: None,
                };
                grants.insert(key, Arc::new(Mutex::new(grant)));
            }
            rows.push(row);
        }
        Ok(json!({ "peers": rows }))
    }

    pub fn use_grant(
        &self,
        key: &str,
        owner: &str,
        peer: &Peer,
        action: &Action,
        client: &Client<'_>,
    ) -> Result<Receipt> {
        let entry = self.0.lock().map_err(|_| UNAVAILABLE)?.get(key).cloned().ok_or(STALE)?;
        // At most one operation holds this grant. No global lock is held during I/O.
        // A poisoned entry or a grant lost across restart cannot authorize a retry.
        let mut grant = entry.try_lock().map_err(|_| Failure(409, "peer_request_busy"))?;
        if !grant.allows(Instant::now(), owner, peer) {
            return Err(STALE);
        }
        match action {
            Action::Send { message, .. } => {
                if let Some((original, receipt)) = &grant.used {
                    return if original == message { receipt.clone() } else { Err(STALE) };
                }
                let receipt = client.send(&peer.id, message);
                // A timeout may hide an accepted task. Keep even failed receipts.
                grant.used = Some((message.clone(), receipt.clone()));
                grant.deadline = Instant::now() + RECEIPT_WINDOW;
                receipt
            }
            Action::Read { task_id, .. } => {
                let Some((_, Ok(receipt))) = &mut grant.used else {
                    return Err(STALE);
                };
                if receipt.task_id.as_ref() != Some(task_id) {
                    return Err(STALE);
                }
                if !receipt.terminal() {
                    *receipt = client.read(&peer.id, task_id)?;
                }
                Ok(receipt.clone())
            }
        }
    }
}

#[test]
fn rejects_the_exact_deadline_for_consent_and_receipts() {
    let now = Instant::now();
    let peer = Peer {
        id: "0123456789abcdef".into(),
        alias: "alpha".into(),
        revision: "v1".into(),
        profile: Some("cred_test".into()),
    };
    for window in [CONSENT_WINDOW, RECEIPT_WINDOW] {
        let grant = Grant {
            owner: "owner".into(),
            peer: peer.clone(),
            deadline: now + window,
            used: None,
        };
        assert!(grant.allows(now, "owner", &peer));
        assert!(!grant.allows(now + window, "owner", &peer));
        assert!(!grant.allows(now + window + Duration::from_secs(1), "owner", &peer));
    }
}
