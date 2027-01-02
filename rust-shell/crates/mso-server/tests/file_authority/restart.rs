//! Exit the writer without Rust destructors. The coordinator keeps the stable
//! ID sent before admission. No child gets a user-selected session to reopen.
use super::*;
use broker::recovery::{
    MutationId,
    Outcome::{self, Recorded, Unknown},
};
use std::{io::Write as _, process::Command};

const CHILD: &str = "MSO_TEST_ONLY_RECEIPT_EXIT";
const TEST: &str = "restart::reconcile_after_process_exit";

fn writer(stage: &str) -> ! {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    let id = MutationId::capture(&scratch, REQUEST.id);
    let bytes = serde_json::to_vec(&id).unwrap();
    scratch.register(id.request, &bytes).unwrap();
    assert!(scratch.register(id.request, &bytes).is_err());
    println!("locator={}", serde_json::to_string(&id).unwrap());
    std::io::stdout().flush().unwrap();
    b.fault = match stage {
        "admission" => Fault::TearAdmission,
        "start" => Fault::TearStart,
        "before" => Fault::StopBeforeEffect,
        "after" => Fault::StopAfterEffect,
        "outcome" => Fault::TearOutcome,
        "conflict" | "success" | "issued" | "expired" => Fault::None,
        _ => panic!("invalid test case"),
    };
    if stage == "conflict" {
        fs::write(scratch.path().join("box/alpha"), "old").unwrap();
    }
    if let Some(ticket) = issue(&mut b, REQUEST) {
        match stage {
            "issued" => (),
            "expired" => b.advance(1000),
            _ => {
                b.claim(Owner, 1, ticket);
            }
        }
    }
    std::process::exit(85);
}

fn run(outer: &Scratch, stage: &str) -> MutationId {
    let output = Command::new(std::env::current_exe().unwrap())
        .args(["--exact", TEST, "--nocapture"])
        .env_clear()
        .env("TMPDIR", outer.path())
        .env(CHILD, stage)
        .output()
        .unwrap();
    assert_eq!(output.status.code(), Some(85));
    let stdout = String::from_utf8(output.stdout).unwrap();
    let json = stdout
        .lines()
        .find_map(|line| line.strip_prefix("locator="))
        .unwrap();
    serde_json::from_str(json).unwrap()
}

fn check(stage: &str, expected: Outcome, payload: Option<&str>) {
    let outer = Scratch::new();
    let id = run(&outer, stage);
    let dir = outer.path().join(&id.session);
    let journal = dir.join("receipts");
    let target = dir.join("box/alpha");
    let log = fs::read(&journal).unwrap();
    let fingerprint = || {
        target
            .metadata()
            .ok()
            .map(|m| (m.ino(), m.ctime(), m.ctime_nsec()))
    };
    let initial = fingerprint();
    for _ in 0..3 {
        assert_eq!(id.reconcile(&outer, Owner), expected, "{stage}");
        assert_eq!(id.reconcile(&outer, OtherOwner), Unknown);
        assert_eq!(id.reconcile(&outer, Viewer), Unknown);
    }
    assert_eq!(fs::read(&journal).unwrap(), log);
    assert_eq!(fingerprint(), initial);
    assert_eq!(fs::read_to_string(target).ok().as_deref(), payload);
    assert_eq!(
        fs::read_dir(dir.join("box")).unwrap().count(),
        usize::from(payload.is_some())
    );
    if matches!(stage, "before" | "after") {
        assert_eq!(
            log,
            b"1 0 Owner write alpha Issued\n1 0 Owner write alpha Started\n"
        );
    }
}

#[test]
fn reconcile_after_process_exit() {
    if let Some(stage) = std::env::var_os(CHILD) {
        writer(stage.to_str().unwrap());
    }
    for stage in ["admission", "issued", "start", "before"] {
        check(stage, Unknown, None);
    }
    for stage in ["after", "outcome"] {
        check(stage, Unknown, Some("synthetic content"));
    }
    check("success", Recorded(Created), Some("synthetic content"));
    check("conflict", Recorded(Conflict), Some("old"));
    check("expired", Recorded(Expired), None);
}

#[test]
fn reconciliation_never_follows_a_replacement_or_reuses_a_local_number() {
    let outer = Scratch::new();
    let first = run(&outer, "success");
    let second = run(&outer, "conflict");
    assert_eq!(first.request, second.request);
    assert_ne!(first.session, second.session);
    let mut wrong = first.clone();
    wrong.session.clone_from(&second.session);
    assert_eq!(wrong.reconcile(&outer, Owner), Unknown);
    wrong.session = "../receipts".into();
    assert_eq!(wrong.reconcile(&outer, Owner), Unknown);
    wrong = first.clone();
    wrong.request += 1;
    assert_eq!(wrong.reconcile(&outer, Owner), Unknown);
    let dir = outer.path().join(&first.session);
    let journal = dir.join("receipts");
    fs::rename(&journal, dir.join("old")).unwrap();
    symlink("old", &journal).unwrap();
    assert_eq!(first.reconcile(&outer, Owner), Unknown);
    fs::remove_file(&journal).unwrap();
    fs::copy(dir.join("old"), &journal).unwrap();
    assert_eq!(first.reconcile(&outer, Owner), Unknown);
    let other = outer.path().join(&second.session);
    fs::rename(&other, outer.path().join("moved")).unwrap();
    symlink("moved", other).unwrap();
    assert_eq!(second.reconcile(&outer, Owner), Unknown);
}

#[test]
fn missing_torn_or_exposed_references_cannot_confirm_an_outcome() {
    use std::os::unix::fs::PermissionsExt;
    let outer = Scratch::new();
    let id = run(&outer, "success");
    let dir = outer.path().join(&id.session);
    let journal = dir.join("receipts");
    let index = dir.join("request-1");
    fs::set_permissions(&journal, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(id.reconcile(&outer, Owner), Unknown);
    fs::set_permissions(&journal, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(id.reconcile(&outer, Owner), Recorded(Created));
    fs::write(&index, "{").unwrap();
    assert_eq!(id.reconcile(&outer, Owner), Unknown);
    fs::remove_file(&index).unwrap();
    assert_eq!(id.reconcile(&outer, Owner), Unknown);
}
