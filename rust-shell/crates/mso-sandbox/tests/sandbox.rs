//! Runs the real `mso-sandbox` binary against a synthetic home with placeholder files.
//! Skips (with a note) where the kernel refuses unprivileged user namespaces, as some CI
//! runners do; there the agent profile must refuse to run, which is checked instead.

use std::path::{Path, PathBuf};
use std::process::{Command, Output};

const BIN: &str = env!("CARGO_BIN_EXE_mso-sandbox");

struct FakeHome(PathBuf);

impl FakeHome {
    fn new(tag: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("mso-sandbox-test-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for dir in [".mso/private", ".config/gh", ".ssh", "app", "work"] {
            std::fs::create_dir_all(root.join(dir)).unwrap();
        }
        for file in [
            ".mso/private/infra-providers.json",
            ".config/gh/hosts.yml",
            ".ssh/id_test",
            "app/.env.local",
            "app/readme",
        ] {
            std::fs::write(root.join(file), "placeholder\n").unwrap();
        }
        std::fs::write(
            root.join(".bashrc"),
            "alias ll=ls\nexport FAKE_TOKEN=placeholder-value\n",
        )
        .unwrap();
        Self(root)
    }
}

impl Drop for FakeHome {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn sandbox(profile: &str, home: &Path, script: &str) -> Output {
    Command::new(BIN)
        .args(["--profile", profile, "--home"])
        .arg(home)
        .arg("--app-dir")
        .arg(home.join("app"))
        .args(["--", "/bin/sh", "-c", script])
        .env("FAKE_SECRET_TOKEN", "placeholder")
        .env("DATABASE_URL", "postgres://app:placeholder@db/app")
        .env("EDITOR", "vi")
        .output()
        .unwrap()
}

fn namespaces_available() -> bool {
    let out = Command::new(BIN)
        .args(["--profile", "agent", "--", "/bin/true"])
        .output()
        .unwrap();
    if out.status.code() == Some(125) {
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(
            stderr.contains("sandbox_unavailable"),
            "unexpected failure: {stderr}"
        );
        eprintln!(
            "skipping: user namespaces unavailable; agent profile refused to run (fail closed)"
        );
        return false;
    }
    true
}

fn readable(home: &Path, profile: &str, rel: &str) -> bool {
    let script =
        format!("test -r \"$HOME/{rel}\" && test -s \"$HOME/{rel}\" && echo yes || echo no");
    let out = sandbox(profile, home, &script);
    String::from_utf8_lossy(&out.stdout).trim() == "yes"
}

#[test]
fn agent_cannot_read_mso_stores_or_tool_credentials_but_keeps_ssh() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("agent");
    assert!(!readable(
        &home.0,
        "agent",
        ".mso/private/infra-providers.json"
    ));
    assert!(!readable(&home.0, "agent", ".config/gh/hosts.yml"));
    assert!(!readable(&home.0, "agent", "app/.env.local"));
    assert!(
        readable(&home.0, "agent", ".ssh/id_test"),
        "owner decision 2026-12-21"
    );
    assert!(readable(&home.0, "agent", "app/readme"));
    let out = sandbox("agent", &home.0, "cat \"$HOME/.bashrc\"");
    let rc = String::from_utf8_lossy(&out.stdout);
    assert!(
        rc.contains("alias ll=ls") && !rc.contains("placeholder-value"),
        "{rc}"
    );
    assert_eq!(
        std::fs::read_to_string(home.0.join(".mso/private/infra-providers.json")).unwrap(),
        "placeholder\n"
    );
}

#[test]
fn owner_keeps_tool_credentials_but_not_mso_stores() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("owner");
    assert!(!readable(
        &home.0,
        "owner",
        ".mso/private/infra-providers.json"
    ));
    assert!(!readable(&home.0, "owner", "app/.env.local"));
    assert!(readable(&home.0, "owner", ".config/gh/hosts.yml"));
}

#[test]
fn environment_loses_secrets() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("env");
    for (profile, editor) in [("agent", false), ("owner", true)] {
        let out = sandbox(profile, &home.0, "env");
        let env = String::from_utf8_lossy(&out.stdout);
        assert!(
            !env.contains("FAKE_SECRET_TOKEN") && !env.contains("DATABASE_URL"),
            "{profile}: {env}"
        );
        assert_eq!(env.contains("EDITOR=vi"), editor, "{profile}");
        assert!(
            env.contains(&format!("HOME={}", home.0.display())),
            "{profile}"
        );
    }
}

#[test]
fn proc_shows_only_the_sandbox() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("proc");
    let out = sandbox("agent", &home.0, "ls /proc | grep -c '^[0-9]'; echo $$");
    let text = String::from_utf8_lossy(&out.stdout);
    let mut lines = text.lines();
    let count: usize = lines.next().unwrap().trim().parse().unwrap();
    assert!(count <= 6, "saw {count} processes");
    assert_eq!(
        lines.next().unwrap().trim(),
        "2",
        "command is the child of the sandbox init"
    );
}

#[test]
fn exit_codes_and_signals_are_reported() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("exit");
    assert_eq!(sandbox("agent", &home.0, "exit 7").status.code(), Some(7));
    assert_eq!(
        sandbox("agent", &home.0, "kill -KILL $$").status.code(),
        Some(137)
    );
    let missing = Command::new(BIN)
        .args(["--profile", "agent", "--", "/nonexistent/x"])
        .output()
        .unwrap();
    assert_eq!(missing.status.code(), Some(127));
}

#[test]
fn background_processes_die_with_the_command() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("tree");
    let marker = format!("{}", 40_000 + std::process::id() % 20_000);
    let script = format!("(sleep {marker} &); sleep 0.1; exit 0");
    assert_eq!(sandbox("agent", &home.0, &script).status.code(), Some(0));
    std::thread::sleep(std::time::Duration::from_millis(300));
    let ps = Command::new("ps").args(["-eo", "args"]).output().unwrap();
    let listing = String::from_utf8_lossy(&ps.stdout);
    assert!(
        !listing
            .lines()
            .any(|l| l.trim() == format!("sleep {marker}")),
        "stray process left"
    );
}

#[test]
fn bad_arguments_exit_with_usage() {
    let out = Command::new(BIN)
        .args(["--profile", "agent"])
        .output()
        .unwrap();
    assert_eq!(out.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&out.stderr).contains("usage:"));
}

#[test]
fn unresolved_masks_never_start_the_command() {
    if !namespaces_available() {
        return;
    }
    let home = FakeHome::new("resolve");
    std::os::unix::fs::symlink(".env.loop", home.0.join("app/.env.loop")).unwrap();
    for profile in ["owner", "agent"] {
        let out = sandbox(profile, &home.0, "echo started");
        assert_eq!(out.status.code(), Some(125));
        assert!(out.stdout.is_empty());
        assert!(String::from_utf8_lossy(&out.stderr).contains("resolve"));
    }
}

/// Forces "no more user namespaces" inside an outer namespace, then checks that the agent
/// profile refuses to run and the owner opt-out still runs.
#[test]
fn agent_profile_fails_closed_without_namespaces() {
    if !namespaces_available() {
        return;
    }
    let script = format!(
        "echo 0 > /proc/sys/user/max_user_namespaces || exit 99; \
         {BIN} --profile agent -- /bin/echo agent-ran; echo agent=$?; \
         {BIN} --profile owner --allow-unconfined -- /bin/echo owner-ran; echo owner=$?"
    );
    let out = match Command::new("unshare")
        .args(["-Ur", "/bin/sh", "-c", &script])
        .output()
    {
        Ok(out) if out.status.code() != Some(99) => out,
        _ => {
            eprintln!("skipping: unshare(1) cannot lower max_user_namespaces here");
            return;
        }
    };
    let stdout = String::from_utf8_lossy(&out.stdout);
    let stderr = String::from_utf8_lossy(&out.stderr);
    assert!(!stdout.contains("agent-ran"), "{stdout}");
    assert!(stdout.contains("agent=125"), "{stdout}");
    assert!(stderr.contains("sandbox_unavailable"), "{stderr}");
    assert!(
        stdout.contains("owner-ran") && stdout.contains("owner=0"),
        "{stdout}"
    );
}
