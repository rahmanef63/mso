//! A single synthetic issuer owns the receipt log, quota and pinned executor.
//! All calls hold exclusive access. No network, serialization of grants, or
//! client-provided claims about outcomes, time or quota.
pub mod recovery;
mod store;
use mso_shell_core::csrf::is_cross_origin_mutation;
use ring::{hmac, rand::SystemRandom};
use std::{collections::HashMap, io};
pub use store::Scratch;
use store::Store;

mod intent;
pub use intent::{Actor, Intent, Op};

// Copy intentionally models replay. No Debug, wire representation or raw token in receipts.
#[derive(Clone, Copy)]
pub struct Ticket(hmac::Tag);

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum State {
    Issued,
    Invalid,
    Limited,
    Started,
    Expired,
    Revoked,
    Moved,
    Created,
    Conflict,
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    None,
    TearAdmission,
    TearStart,
    StopBeforeEffect,
    StopAfterEffect,
    TearOutcome,
}

struct Grant {
    intent: Intent,
    expires: u64,
    epoch: u64,
}

#[derive(Default)]
struct Window {
    until: u64,
    used: u32,
}

pub struct Broker {
    store: Store,
    key: hmac::Key,
    clock: u64,
    epoch: u64,
    sealed: bool,
    windows: HashMap<(Actor, &'static str), Window>,
    receipts: HashMap<u64, State>,
    pending: HashMap<u64, Grant>,
    pub fault: Fault,
}

impl Broker {
    pub fn fresh(scratch: &Scratch) -> io::Result<Self> {
        Ok(Self {
            store: Store::fresh(scratch)?,
            key: hmac::Key::generate(hmac::HMAC_SHA256, &SystemRandom::new())
                .map_err(|_| io::Error::other("no entropy"))?,
            clock: 0,
            epoch: 1,
            sealed: false,
            windows: HashMap::new(),
            receipts: HashMap::new(),
            pending: HashMap::new(),
            fault: Fault::None,
        })
    }

    fn record(&mut self, req: Intent, state: State) -> Option<State> {
        let target = if req.valid() && state != State::Limited {
            req.leaf
        } else {
            "-"
        };
        let line = format!(
            "{} {} {:?} {} {} {:?}",
            req.id,
            self.clock,
            req.actor,
            req.op.action(),
            target,
            state
        );
        let tear = matches!(
            (self.fault, state),
            (Fault::TearAdmission, State::Issued)
                | (Fault::TearStart, State::Started)
                | (Fault::TearOutcome, State::Created)
        );
        self.store.append(&line, tear).ok()?;
        self.receipts.insert(req.id, state);
        self.sealed = false;
        Some(state)
    }

    pub fn issue(&mut self, req: Intent, site: &str) -> Option<Ticket> {
        if self.sealed
            || self.receipts.len() >= 256
            || self.receipts.contains_key(&req.id)
            || req.actor == Actor::Viewer
            || is_cross_origin_mutation("POST", Some(site), None, None, None, None)
            || site != "same-origin"
        {
            return None;
        }
        // A failed admission append poisons this authority. No later operation
        // can observe or spend an unrecorded quota change.
        self.sealed = true;
        let bucket = self
            .windows
            .entry((req.actor, req.op.action()))
            .or_default();
        if bucket.used == 0 || self.clock > bucket.until {
            *bucket = Window {
                used: 0,
                until: self.clock.checked_add(60_000)?,
            };
        }
        if bucket.used >= 120 {
            self.record(req, State::Limited)?;
            return None;
        }
        bucket.used += 1;
        if !req.valid() {
            self.record(req, State::Invalid)?;
            return None;
        }
        // A globally single-use ID indexes immutable scope within this issuer.
        let ticket = Ticket(hmac::sign(&self.key, &req.id.to_be_bytes()));
        let grant = Grant {
            intent: req,
            expires: self.clock.checked_add(1000)?,
            epoch: self.epoch,
        };
        self.record(req, State::Issued)?;
        self.pending.insert(req.id, grant);
        Some(ticket)
    }

    pub fn claim(&mut self, actor: Actor, id: u64, ticket: Ticket) -> Option<State> {
        if self.sealed {
            return None;
        }
        let grant = self.pending.get(&id)?;
        if grant.intent.actor != actor
            || hmac::verify(&self.key, &id.to_be_bytes(), ticket.0.as_ref()).is_err()
        {
            return None;
        }
        self.sealed = true;
        let grant = self.pending.remove(&id)?;
        let req = grant.intent;
        if grant.epoch != self.epoch {
            return self.record(req, State::Revoked);
        }
        if self.clock >= grant.expires {
            return self.record(req, State::Expired);
        }
        if !matches!(self.store.same_root(), Ok(true)) {
            return self.record(req, State::Moved);
        }
        self.record(req, State::Started)?;
        self.sealed = true;
        if self.fault == Fault::StopBeforeEffect {
            return None;
        }
        let created = self.store.apply(req.leaf, req.op).ok()?;
        if self.fault == Fault::StopAfterEffect {
            return None;
        }
        self.record(
            req,
            if created {
                State::Created
            } else {
                State::Conflict
            },
        )
    }

    pub fn receipt(&self, id: u64) -> Option<State> {
        self.receipts.get(&id).copied()
    }

    pub fn revoke(&mut self) {
        self.epoch += 1;
    }

    pub fn advance(&mut self, millis: u64) {
        self.clock = self.clock.checked_add(millis).unwrap();
        // Lost clients cannot leave reusable or silently refunded grants.
        let expired: Vec<_> = self
            .pending
            .values()
            .filter(|g| self.clock >= g.expires)
            .map(|g| g.intent)
            .collect();
        for req in expired {
            if self.sealed {
                break;
            }
            self.sealed = true;
            self.pending.remove(&req.id);
            self.record(req, State::Expired);
        }
    }
}
