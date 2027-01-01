//! Consume explicit Bun method/path pairs from check-proxy-parity.mjs.
use mso_shell_core::{
    changelog, fs_files,
    ownership::{method_owner, Owner, AUTH_ME, DISCOVERY_OPTIONS, PREFLIGHT_ONLY, ROUTES},
    service_worker, sys_api,
};
use std::{collections::BTreeSet, io::stdin};

fn main() {
    let mut pairs = BTreeSet::new();
    for line in stdin().lines() {
        assert!(pairs.insert(line.unwrap()), "duplicate route");
    }
    assert_eq!(pairs.len(), 210, "review changed Bun denominator");
    let mut native = 0;
    println!("method\tpath\tdev_owner\tlinux_cockpit\tdefault_install");
    for pair in pairs {
        let (method, path) = pair.split_once(' ').unwrap();
        let (dev, cockpit) = if method_owner(method, path) == Owner::Rust {
            native += 1;
            let mode = match path {
                sys_api::STATS | sys_api::PROCESSES | AUTH_ME => "default",
                service_worker::PATH | changelog::PATH => "opt-in",
                _ if fs_files::ROUTES.contains(&path) => "default",
                _ => "-",
            };
            ("Rust", mode)
        } else {
            ("Bun", "-")
        };
        println!("{method}\t{path}\t{dev}\t{cockpit}\tBun");
    }
    assert_eq!(
        native,
        ROUTES
            .iter()
            .filter(|(_, owner)| *owner == Owner::Rust)
            .count()
            + DISCOVERY_OPTIONS.len()
            + PREFLIGHT_ONLY.len(),
        "missing or duplicate development method/path"
    );
}
