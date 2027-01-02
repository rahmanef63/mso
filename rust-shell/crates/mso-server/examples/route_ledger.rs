//! Consume explicit Bun method/path pairs from check-proxy-parity.mjs.
use mso_shell_core::{
    changelog, fs_files,
    ownership::{
        method_owner, Owner, AUTH_ME, DELETE_ONLY, DISCOVERY_OPTIONS, MCP_PREFLIGHT, PACKAGES,
        PREFLIGHT_ONLY, ROUTES,
    },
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
    let paired = std::env::args().any(|a| a == "--paired");
    let audit = std::env::args().any(|a| a == "--paired-preflight");
    let extra = if paired {
        "\tpaired_package_reader"
    } else {
        ""
    };
    let label = if audit { "\tpaired_mcp_preflight" } else { "" };
    let mut preflights = 0;
    let mut paired_count = 0;
    println!("method\tpath\tdev_owner\tlinux_cockpit\tdefault_install{extra}{label}");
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
        let scope = if !paired {
            ""
        } else if method == "GET" && path == PACKAGES {
            paired_count += 1;
            "\tRust+BunAdmission"
        } else {
            "\t-"
        };
        let policy = if !audit {
            ""
        } else if method == "OPTIONS" && path == MCP_PREFLIGHT {
            preflights += 1;
            "\tRust+BunOriginAudit"
        } else {
            "\t-"
        };
        println!("{method}\t{path}\t{dev}\t{cockpit}\tBun{scope}{policy}");
    }
    assert_eq!(preflights, usize::from(audit));
    assert_eq!(paired_count, usize::from(paired));
    assert_eq!(
        native,
        ROUTES
            .iter()
            .filter(|(_, owner)| *owner == Owner::Rust)
            .count()
            + DISCOVERY_OPTIONS.len()
            + PREFLIGHT_ONLY.len()
            + DELETE_ONLY.len(),
        "missing or duplicate development method/path"
    );
}
