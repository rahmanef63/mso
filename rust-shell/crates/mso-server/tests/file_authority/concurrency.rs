use super::*;
use std::{
    sync::{Barrier, Mutex},
    thread,
};

fn race(f: impl Fn(u64) -> bool + Sync) -> usize {
    let ready = Barrier::new(8);
    thread::scope(|s| {
        let ready = &ready;
        let f = &f;
        let threads: Vec<_> = (0..8)
            .map(|i| {
                s.spawn(move || {
                    ready.wait();
                    f(i)
                })
            })
            .collect();
        threads
            .into_iter()
            .map(|t| usize::from(t.join().unwrap()))
            .sum()
    })
}

#[test]
fn one_last_slot_shared_by_all_callers_and_no_timeout_refund() {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    let invalid = Intent {
        leaf: "..",
        ..REQUEST
    };
    for id in 1..120 {
        assert!(issue(&mut b, Intent { id, ..invalid }).is_none());
    }
    let lock = Mutex::new(b);
    let winners = race(|i| {
        let req = Intent {
            id: 120 + i,
            ..REQUEST
        };
        issue(&mut lock.lock().unwrap(), req).is_some()
    });
    assert_eq!(winners, 1);
    let mut b = lock.into_inner().unwrap();
    assert_eq!(scratch.journal().matches(" Limited\n").count(), 7);
    let mkdir = Intent {
        id: 128,
        op: Mkdir,
        ..REQUEST
    };
    let other = Intent {
        id: 129,
        actor: OtherOwner,
        ..REQUEST
    };
    assert!(issue(&mut b, mkdir).is_some());
    assert!(issue(&mut b, other).is_some());
    b.advance(60_000);
    assert!(issue(&mut b, Intent { id: 130, ..REQUEST }).is_none());
    assert_eq!(b.receipt(130), Some(Limited));
    b.advance(1);
    assert!(issue(&mut b, Intent { id: 131, ..REQUEST }).is_some());
    assert!(issue(&mut b, Intent { id: 130, ..REQUEST }).is_none());
    assert_eq!(scratch.journal().matches(" Expired\n").count(), 3);
}

#[test]
fn concurrent_duplicates_execute_once() {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    let t = issue(&mut b, REQUEST).unwrap();
    let lock = Mutex::new(b);
    assert_eq!(
        race(|_| lock.lock().unwrap().claim(Owner, 1, t) == Some(Created)),
        1
    );
    assert_eq!(scratch.journal().lines().count(), 3);
    assert_eq!(scratch.journal().matches(" Started\n").count(), 1);
}

#[test]
fn concurrent_issuers_cannot_split_one_session() {
    let scratch = Scratch::new();
    assert_eq!(race(|_| Broker::fresh(&scratch).is_ok()), 1);
    assert!(Broker::fresh(&scratch).is_err());
}

#[test]
fn full_receipt_table_never_evicts_a_used_id() {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    let ticket = issue(&mut b, REQUEST).unwrap();
    assert_eq!(b.claim(Owner, 1, ticket), Some(Created));
    for id in 2..=256 {
        let _ = issue(&mut b, Intent { id, ..REQUEST });
    }
    b.advance(60_001);
    assert_eq!(b.receipt(256), Some(Limited));
    assert!(issue(&mut b, Intent { id: 257, ..REQUEST }).is_none());
    assert_eq!(b.receipt(1), Some(Created));
    assert_eq!(b.claim(Owner, 1, ticket), None);
}
