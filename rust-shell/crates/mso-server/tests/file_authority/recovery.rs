//! Read-only reconciliation after the sole issuer has exited. There is no
//! grant, replay, repair, write handle or lookup of the destination here.
use super::{Actor, Scratch, State};
use nix::{
    fcntl::{openat, OFlag},
    sys::stat::Mode,
    unistd::Uid,
};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs::File, io::Read, os::unix::fs::MetadataExt};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct MutationId {
    pub session: String,
    pub request: u64,
    device: u64,
    inode: u64,
}

#[derive(Debug, Clone, Copy, Eq, PartialEq)]
pub enum Outcome {
    Recorded(State),
    Unknown,
}

const MAX: u64 = 256 * 3 * 128;

fn open(base: &File, name: &str, directory: bool) -> Option<File> {
    let mut flags = OFlag::O_RDONLY | OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK | OFlag::O_CLOEXEC;
    if directory {
        flags |= OFlag::O_DIRECTORY;
    }
    let file = File::from(openat(base, name, flags, Mode::empty()).ok()?);
    let meta = file.metadata().ok()?;
    if meta.uid() != Uid::effective().as_raw()
        || meta.mode() & 0o077 != 0
        || (!directory && (!meta.is_file() || meta.nlink() != 1 || meta.len() > MAX))
    {
        return None;
    }
    Some(file)
}

impl MutationId {
    // Trusted coordinator retains this locator before dispatch. It conveys no
    // authority to run an operation. Inode identity is local to this fixture.
    pub fn capture(scratch: &Scratch, request: u64) -> Self {
        let session = scratch
            .path()
            .file_name()
            .unwrap()
            .to_str()
            .unwrap()
            .to_owned();
        let file = open(&scratch.base, "receipts", false).unwrap();
        let meta = file.metadata().unwrap();
        Self {
            session,
            request,
            device: meta.dev(),
            inode: meta.ino(),
        }
    }

    pub fn reconcile(&self, parent: &Scratch, actor: Actor) -> Outcome {
        self.read(parent)
            .and_then(|log| resolve(&log, actor, self.request))
            .map_or(Outcome::Unknown, Outcome::Recorded)
    }

    fn read(&self, parent: &Scratch) -> Option<String> {
        let nonce = self.session.strip_prefix("mso-once-")?;
        if nonce.len() != 32 || !nonce.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let dir = open(&parent.base, &self.session, true)?;
        let index = open(&dir, &format!("request-{}", self.request), false)?;
        let mut bytes = Vec::new();
        index.take(513).read_to_end(&mut bytes).ok()?;
        if bytes.len() > 512 || bytes != serde_json::to_vec(self).ok()? {
            return None;
        }
        let journal = open(&dir, "receipts", false)?;
        let before = journal.metadata().ok()?;
        if (before.dev(), before.ino()) != (self.device, self.inode) {
            return None;
        }
        let mut log = String::new();
        let len = (&journal).take(MAX + 1).read_to_string(&mut log).ok()? as u64;
        let after = journal.metadata().ok()?;
        let stamp = |m: &std::fs::Metadata| (m.len(), m.ctime(), m.ctime_nsec());
        (len == before.len() && stamp(&before) == stamp(&after)).then_some(log)
    }
}

struct Row<'a> {
    owner: &'a str,
    action: &'a str,
    target: &'a str,
    state: State,
}

fn number(s: &str) -> Option<u64> {
    let n: u64 = s.parse().ok()?;
    (n.to_string() == s).then_some(n)
}

// Validate every row, including unrelated records and the tail, before
// returning any terminal result. IDs need not arrive in numeric order.
fn resolve(log: &str, actor: Actor, request: u64) -> Option<State> {
    use State::*;
    let mut rows: HashMap<u64, Row<'_>> = HashMap::new();
    let mut last = 0;
    let mut active = None;
    for line in log.strip_suffix('\n')?.split('\n') {
        if line.len() > 127 {
            return None;
        }
        let fields: [&str; 6] = line.split(' ').collect::<Vec<_>>().try_into().ok()?;
        let [id, time, owner, action, target, status] = fields;
        let id = number(id)?;
        let now = number(time)?;
        if now < last
            || !matches!(owner, "Owner" | "OtherOwner")
            || !matches!(action, "write" | "mkdir")
        {
            return None;
        }
        last = now;
        if active.is_some_and(|started| started != id) {
            return None;
        }
        let previous = rows.get(&id);
        if previous.is_some_and(|r| (r.owner, r.action, r.target) != (owner, action, target)) {
            return None;
        }
        let state = match (previous.map(|r| r.state), status) {
            (None, "Issued") if matches!(target, "alpha" | "beta" | "gamma") => Issued,
            (None, "Invalid") if target == "-" => Invalid,
            (None, "Limited") if target == "-" => Limited,
            (Some(Issued), "Started") => Started,
            (Some(Issued), "Revoked") => Revoked,
            (Some(Issued), "Expired") => Expired,
            (Some(Issued), "Moved") => Moved,
            (Some(Started), "Created") => Created,
            (Some(Started), "Conflict") => Conflict,
            _ => return None,
        };
        active = (state == Started).then_some(id);
        rows.insert(
            id,
            Row {
                owner,
                action,
                target,
                state,
            },
        );
        if rows.len() > 256 {
            return None;
        }
    }
    let row = rows.get(&request)?;
    (row.owner == format!("{actor:?}") && !matches!(row.state, Started | Issued))
        .then_some(row.state)
}

#[test]
fn reject_inconsistent_history_instead_of_searching_for_the_last_success() {
    let valid = "1 1 Owner write alpha Issued\n1 2 Owner write alpha Started\n1 2 Owner write alpha Created\n";
    assert_eq!(resolve(valid, Actor::Owner, 1), Some(State::Created));
    for broken in [
        valid.trim_end().to_owned(),
        valid.replace("alpha Started", "beta Started"),
        valid.replace("1 1 Owner", "1 3 Owner"),
        valid.replace("1 2 Owner", "1 2 OtherOwner"),
        valid.replace("write alpha Started", "mkdir alpha Started"),
        valid.replace("1 2 Owner write alpha Started\n", ""),
        valid.replace("alpha Started", "alpha Expired"),
        valid.replace("Started\n", "Started\n2 2 Owner write beta Issued\n"),
        format!("{valid}1 2 Owner write alpha Conflict\n"),
        format!("{valid}2 2 Owner write alpha Created\n"),
        format!("{valid}2 2 Owner write alpha Iss"),
        format!("{valid}1 2 Owner write alpha Issued\n"),
    ] {
        assert_eq!(resolve(&broken, Actor::Owner, 1), None);
    }
}
