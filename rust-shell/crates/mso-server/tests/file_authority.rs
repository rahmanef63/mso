//! Synthetic Files authority proof only. No server feature, listener or real credentials.
#![cfg(all(target_os = "linux", target_env = "gnu"))]
#![forbid(unsafe_code)]

#[path = "file_authority/mod.rs"]
mod broker;
#[path = "file_authority/concurrency.rs"]
mod concurrency;
#[path = "file_authority/failures.rs"]
mod failures;
#[path = "file_authority/restart.rs"]
mod restart;
use broker::{Actor::*, Broker, Fault, Intent, Op::*, Scratch, State::*, Ticket};
use std::{
    fs,
    os::unix::fs::{symlink, MetadataExt},
};

const REQUEST: Intent = Intent {
    id: 1,
    actor: Owner,
    leaf: "alpha",
    op: Write("synthetic content"),
};
fn issue(b: &mut Broker, req: Intent) -> Option<Ticket> {
    b.issue(req, "same-origin")
}

#[test]
fn scope_and_replay_are_checked_even_after_a_lost_response() {
    let scratch = Scratch::new();
    let other = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    assert!(Broker::fresh(&scratch).is_err());
    assert!(issue(
        &mut b,
        Intent {
            actor: Viewer,
            ..REQUEST
        }
    )
    .is_none());
    assert!(b.issue(REQUEST, "cross-site").is_none());
    assert!(scratch.journal().is_empty());
    let t = issue(&mut b, REQUEST).unwrap();
    let different = Intent {
        id: 2,
        leaf: "beta",
        op: Mkdir,
        ..REQUEST
    };
    let t2 = issue(&mut b, different).unwrap();
    let foreign = issue(&mut Broker::fresh(&other).unwrap(), REQUEST).unwrap();
    assert!(issue(&mut b, Intent { id: 1, ..different }).is_none());
    assert!(issue(
        &mut b,
        Intent {
            op: Write("changed"),
            ..REQUEST
        }
    )
    .is_none());
    assert_eq!(b.claim(Owner, 1, foreign), None);
    assert_eq!(b.claim(OtherOwner, 1, t), None);
    assert_eq!(b.claim(Owner, 2, t), None);
    assert_eq!(b.claim(Owner, 1, t2), None);
    assert_eq!(b.receipt(1), Some(Issued));
    assert_eq!(fs::read_dir(scratch.path().join("box")).unwrap().count(), 0);
    b.claim(Owner, 1, t); // Simulate a dropped success response.
    assert_eq!(b.receipt(1), Some(Created));
    assert_eq!(b.claim(Owner, 1, t), None);
    assert!(issue(&mut b, REQUEST).is_none());
    assert_eq!(b.claim(Owner, 2, t2), Some(Created));
    let file = scratch.path().join("box/alpha");
    assert_eq!(fs::read_to_string(&file).unwrap(), "synthetic content");
    assert_eq!(file.metadata().unwrap().mode() & 0o777, 0o600);
    assert_eq!(
        scratch.path().join("box/beta").metadata().unwrap().mode() & 0o777,
        0o700
    );
    assert_eq!(
        scratch.journal(),
        concat!(
            "1 0 Owner write alpha Issued\n2 0 Owner mkdir beta Issued\n",
            "1 0 Owner write alpha Started\n1 0 Owner write alpha Created\n",
            "2 0 Owner mkdir beta Started\n2 0 Owner mkdir beta Created\n"
        )
    );
}

#[test]
fn malformed_paths_never_leave_the_private_root_or_enter_the_journal() {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    for (i, leaf) in [
        "",
        ".",
        "..",
        "../escape",
        "/alpha",
        "alpha/",
        "a/b",
        "a\\b",
        ".env",
        "id_ed25519",
        ".pending",
        "alpha\0",
        "a\nforged",
    ]
    .into_iter()
    .enumerate()
    {
        let id = i as u64;
        assert!(issue(
            &mut b,
            Intent {
                id,
                leaf,
                ..REQUEST
            }
        )
        .is_none());
        assert_eq!(b.receipt(id), Some(Invalid));
    }
    assert!(scratch
        .journal()
        .lines()
        .all(|s| s.ends_with("write - Invalid")));
    assert_eq!(fs::read_dir(scratch.path().join("box")).unwrap().count(), 0);
    assert!(!scratch.path().join("escape").exists());
}

#[test]
fn expiry_and_epoch_rotation_burn_the_id() {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    let t = issue(&mut b, REQUEST).unwrap();
    b.advance(999);
    assert_eq!(b.receipt(1), Some(Issued));
    b.advance(1);
    assert_eq!(b.receipt(1), Some(Expired));
    assert_eq!(b.claim(Owner, 1, t), None);
    assert!(issue(&mut b, REQUEST).is_none());
    let t = issue(&mut b, Intent { id: 2, ..REQUEST }).unwrap();
    b.revoke();
    assert_eq!(b.claim(Owner, 2, t), Some(Revoked));
    assert_eq!(b.claim(Owner, 2, t), None);
    assert_eq!(fs::read_dir(scratch.path().join("box")).unwrap().count(), 0);
}
