//! The Rust host metrics against the values Bun produces from the same input.
//! `lib/host/sys-parity-fixture.test.ts` checks the same file with the TypeScript code, so
//! a change on either side fails until both agree.

use mso_shell_core::{sys_metrics, sys_procs};
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/sys-parity.json")).unwrap()
}

#[test]
fn cpu_times_match_bun() {
    for case in fixture()["cpu"].as_array().unwrap() {
        let times = sys_metrics::parse_cpu_times(case["stat"].as_str().unwrap());
        assert_eq!(
            json!({ "idle": times.idle, "total": times.total }),
            case["expected"]
        );
    }
}

#[test]
fn network_totals_match_bun() {
    for case in fixture()["net"].as_array().unwrap() {
        let net = sys_metrics::parse_net_totals(case["dev"].as_str().unwrap());
        assert_eq!(json!({ "rx": net.rx, "tx": net.tx }), case["expected"]);
    }
}

#[test]
fn process_rows_match_bun() {
    let fixture = fixture();
    let processes = &fixture["processes"];
    let entries: Vec<(&str, &str)> = processes["entries"]
        .as_array()
        .unwrap()
        .iter()
        .map(|entry| {
            (
                entry["stat"].as_str().unwrap(),
                entry["status"].as_str().unwrap(),
            )
        })
        .collect();
    let list = sys_procs::list_processes(entries, processes["nowTicks"].as_u64().unwrap());
    let body: Value = serde_json::from_str(&sys_procs::processes_to_json(&list)).unwrap();
    assert_eq!(body, processes["expected"]);
}
