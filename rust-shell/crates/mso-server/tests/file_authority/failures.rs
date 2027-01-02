use super::*;

#[test]
fn replaced_directory_or_symlink_invalidates_the_grant() {
    for link in [false, true] {
        let scratch = Scratch::new();
        let mut b = Broker::fresh(&scratch).unwrap();
        let ticket = issue(&mut b, REQUEST).unwrap();
        let root = scratch.path().join("box");
        let old = scratch.path().join("old");
        let sibling = scratch.path().join("sibling");
        fs::create_dir(&sibling).unwrap();
        fs::rename(&root, &old).unwrap();
        if link {
            symlink(&sibling, &root).unwrap();
        } else {
            fs::create_dir(&root).unwrap();
        }
        assert_eq!(b.claim(Owner, 1, ticket), Some(Moved));
        assert_eq!(b.claim(Owner, 1, ticket), None);
        for dir in [old, root, sibling] {
            assert_eq!(fs::read_dir(dir).unwrap().count(), 0);
        }
        assert!(!scratch.journal().contains("Started"));
    }
}

#[test]
fn conflicts_leave_files_directories_and_links_in_place() {
    for op in [Mkdir, Write("replacement")] {
        for kind in ["file", "dir", "link", "dangling"] {
            let scratch = Scratch::new();
            let mut b = Broker::fresh(&scratch).unwrap();
            let ticket = issue(&mut b, Intent { op, ..REQUEST }).unwrap();
            let leaf = scratch.path().join("box/alpha");
            let sentinel = scratch.path().join("sentinel");
            fs::write(&sentinel, "untouched").unwrap();
            match kind {
                "file" => fs::write(&leaf, "old").unwrap(),
                "dir" => fs::create_dir(&leaf).unwrap(),
                "link" => symlink(&sentinel, &leaf).unwrap(),
                _ => symlink("../missing", &leaf).unwrap(),
            }
            let before = leaf.symlink_metadata().unwrap();
            assert_eq!(b.claim(Owner, 1, ticket), Some(Conflict));
            assert_eq!(b.claim(Owner, 1, ticket), None);
            assert_eq!(leaf.symlink_metadata().unwrap().ino(), before.ino());
            if kind == "file" {
                assert_eq!(fs::read_to_string(leaf).unwrap(), "old");
            }
            assert_eq!(fs::read_to_string(sentinel).unwrap(), "untouched");
            assert_eq!(fs::read_dir(scratch.path().join("box")).unwrap().count(), 1);
            assert!(scratch.journal().ends_with("alpha Conflict\n"));
        }
    }
}

#[test]
fn exclusive_stage_collision_never_unlinks_another_entry() {
    let scratch = Scratch::new();
    let mut b = Broker::fresh(&scratch).unwrap();
    let ticket = issue(&mut b, REQUEST).unwrap();
    let temp = scratch.path().join("box/.pending");
    fs::write(&temp, "prior").unwrap();
    assert_eq!(b.claim(Owner, 1, ticket), None);
    assert_eq!(b.receipt(1), Some(Started));
    assert_eq!(fs::read_to_string(temp).unwrap(), "prior");
    assert!(!scratch.path().join("box/alpha").exists());
    assert!(issue(&mut b, Intent { id: 2, ..REQUEST }).is_none());
}

#[test]
fn torn_receipts_and_interrupted_commits_permanently_seal_the_session() {
    for fault in [
        Fault::TearAdmission,
        Fault::TearStart,
        Fault::StopBeforeEffect,
        Fault::StopAfterEffect,
        Fault::TearOutcome,
    ] {
        let scratch = Scratch::new();
        let mut b = Broker::fresh(&scratch).unwrap();
        b.fault = fault;
        let t = issue(&mut b, REQUEST);
        assert_eq!(t.is_none(), fault == Fault::TearAdmission);
        if let Some(t) = t {
            assert_eq!(b.claim(Owner, 1, t), None);
            b.fault = Fault::None;
            assert_eq!(b.claim(Owner, 1, t), None);
        }
        assert!(issue(&mut b, REQUEST).is_none());
        assert!(issue(&mut b, Intent { id: 2, ..REQUEST }).is_none());
        let committed = matches!(fault, Fault::StopAfterEffect | Fault::TearOutcome);
        let log = scratch.journal();
        assert_eq!(
            log.contains("Started\n"),
            committed || fault == Fault::StopBeforeEffect
        );
        assert!(!log.contains("Created"));
        assert_eq!(
            log.ends_with('\n'),
            matches!(fault, Fault::StopBeforeEffect | Fault::StopAfterEffect)
        );
        assert_eq!(scratch.path().join("box/alpha").exists(), committed);
        drop(b);
        assert!(Broker::fresh(&scratch).is_err());
        assert_eq!(scratch.journal(), log);
    }
}

// The parent owns the enclosing temporary tree. The child creates its own
// fresh random fixture inside it, then exits without Rust destructors.
#[test]
fn abrupt_exit_leaves_an_ambiguous_receipt_on_either_side_of_commit() {
    const CHILD: &str = "MSO_TEST_ONLY_RECEIPT_EXIT";
    if let Ok(stage) = std::env::var(CHILD) {
        let scratch = Scratch::new();
        let mut b = Broker::fresh(&scratch).unwrap();
        let ticket = issue(&mut b, REQUEST).unwrap();
        b.fault = match stage.as_str() {
            "before" => Fault::StopBeforeEffect,
            "after" => Fault::StopAfterEffect,
            _ => panic!("invalid test case"),
        };
        assert_eq!(b.claim(Owner, 1, ticket), None);
        std::process::exit(85);
    }
    for stage in ["before", "after"] {
        let outer = Scratch::new();
        let status = std::process::Command::new(std::env::current_exe().unwrap())
            .args([
                "--exact",
                "failures::abrupt_exit_leaves_an_ambiguous_receipt_on_either_side_of_commit",
            ])
            .env_clear()
            .env("TMPDIR", outer.path())
            .env(CHILD, stage)
            .stdout(std::process::Stdio::null())
            .status()
            .unwrap();
        assert_eq!(status.code(), Some(85));
        let mut dirs = fs::read_dir(outer.path()).unwrap();
        let dir = dirs.next().unwrap().unwrap().path();
        assert!(dirs.next().is_none());
        assert_eq!(
            fs::read_to_string(dir.join("receipts")).unwrap(),
            "1 0 Owner write alpha Issued\n1 0 Owner write alpha Started\n"
        );
        assert_eq!(dir.join("box/alpha").exists(), stage == "after");
    }
}
