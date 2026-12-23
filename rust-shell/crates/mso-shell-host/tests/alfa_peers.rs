mod peer_fixture;

use peer_fixture::{call, post, Fixture, AUTH, ID};
use serde_json::{json, Value};
use std::sync::Barrier;
use std::thread;

fn send(grant: &Value) -> Value {
    json!({"peerId":ID,"grant":grant,"consent":true,"message":"Hello 👋"})
}

#[test]
fn sends_once_then_reads_only_the_returned_task() {
    let f = Fixture::launch();
    let grant = f.grant();
    let submitted = send(&grant);
    let read = json!({"peerId":ID,"grant":grant,"taskId":"task_1"});
    assert_eq!(post(f.addr, &read).0, 409);
    let first = post(f.addr, &submitted);
    assert_eq!(first, (200, json!({"peerId":ID,"taskId":"task_1","state":"TASK_STATE_SUBMITTED"})));
    assert_eq!(post(f.addr, &submitted), first);
    let other = json!({"peerId":ID,"grant":grant,"taskId":"unrelated"});
    assert_eq!(post(f.addr, &other).0, 409);
    let complete = (200, json!({"peerId":ID,"state":"TASK_STATE_COMPLETED",
        "taskId":"task_1","text":"done"}));
    assert_eq!(post(f.addr, &read), complete);
    assert_eq!(post(f.addr, &read), complete);
    assert_eq!(post(f.addr, &submitted), complete);
    let log = f.state.lock().unwrap();
    assert_eq!(log.sends, vec![json!({"action":"send","target":ID,
        "message":"Hello 👋","returnImmediately":true})]);
    assert_eq!(log.reads, 1);
}

#[test]
fn rejects_revoked_grants_identity_changes_and_replays_on_another_host() {
    let f = Fixture::launch();
    let body = send(&f.grant());
    f.state.lock().unwrap().role = "operator";
    assert_eq!(post(f.addr, &body).0, 403);
    f.state.lock().unwrap().role = "owner";
    f.state.lock().unwrap().owner = "owner2";
    assert_eq!(post(f.addr, &body).0, 409);
    f.state.lock().unwrap().owner = "owner1";
    f.state.lock().unwrap().bound = false;
    assert_eq!(post(f.addr, &body).0, 409);
    let (_, peers) = call(f.addr, "GET", AUTH, "");
    assert!(peers["peers"][0].get("grant").is_none());
    f.state.lock().unwrap().bound = true;
    f.state.lock().unwrap().revision = 2;
    assert_eq!(post(f.addr, &body).0, 409);
    assert!(f.state.lock().unwrap().sends.is_empty());
    drop(f);
    let fresh = Fixture::launch();
    assert_eq!(post(fresh.addr, &body).0, 409);
    assert!(fresh.state.lock().unwrap().sends.is_empty());
}

#[test]
fn enforces_session_origin_consent_and_strict_text_only_schema() {
    let f = Fixture::launch();
    let addr = f.addr;
    assert_eq!(call(addr, "GET", "", "").0, 401);
    assert_eq!(call(addr, "DELETE", AUTH, "").0, 405);
    f.state.lock().unwrap().role = "viewer";
    assert_eq!(call(addr, "GET", AUTH, "").0, 403);
    f.state.lock().unwrap().role = "owner";
    let grant = f.grant();
    let body = send(&grant);
    let origin = "Cookie: session=fixture\r\nSec-Fetch-Site: cross-site\r\n";
    assert_eq!(call(addr, "POST", origin, &body.to_string()).0, 403);
    for (key, value, status) in [
        ("message", json!(" "), 400),
        ("message", json!("ü".repeat(12289)), 413),
        ("consent", json!(false), 403),
        ("peerId", json!("https://unregistered.invalid"), 409),
        ("peerId", json!("0123456789abcdee"), 409),
        ("grant", json!("unknown"), 409),
        ("taskId", json!("mixed"), 400),
        ("history", json!([]), 400),
        ("attachments", json!([]), 400),
    ] {
        let mut invalid = body.clone();
        invalid[key] = value;
        assert_eq!(post(addr, &invalid).0, status);
    }
    let mut missing = body.clone();
    missing.as_object_mut().unwrap().remove("consent");
    assert_eq!(post(addr, &missing).0, 400);
    assert!(f.state.lock().unwrap().sends.is_empty());
}

#[test]
fn concurrent_and_changed_retries_cannot_dispatch_twice() {
    let f = Fixture::launch();
    let mut body = send(&f.grant());
    let start = Barrier::new(4);
    thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| {
                start.wait();
                assert!(matches!(post(f.addr, &body).0, 200 | 409));
            });
        }
    });
    assert_eq!(post(f.addr, &body).0, 200);
    body["message"] = json!("changed");
    assert_eq!(post(f.addr, &body).0, 409);
    assert_eq!(f.state.lock().unwrap().sends.len(), 1);
}

#[test]
fn direct_agent_reply_and_unknown_delivery_are_never_invented_or_resent() {
    let f = Fixture::launch();
    f.state.lock().unwrap().submitted = json!({"response":{"message":{"role":"ROLE_AGENT",
        "parts":[{"text":"Hi"},{"text":"!"}],"metadata":{"internal":"ignored"}}}});
    let data = send(&f.grant());
    assert_eq!(post(f.addr, &data), (200, json!({"peerId":ID,"state":"MESSAGE","text":"Hi!"})));
    f.state.lock().unwrap().submitted = Value::Null;
    let retry = send(&f.grant());
    for _ in 0..2 {
        assert_eq!(post(f.addr, &retry), (502, json!({"error":"peer_delivery_unconfirmed"})));
    }
    assert_eq!(f.state.lock().unwrap().sends.len(), 2);
}

#[test]
fn refuses_unusable_task_ids_wrong_task_replies_and_owner_echoes() {
    let f = Fixture::launch();
    let grant = f.grant();
    assert_eq!(post(f.addr, &send(&grant)).0, 200);
    f.state.lock().unwrap().task["id"] = json!("wrong_task");
    assert_eq!(post(f.addr, &json!({"peerId":ID,"grant":grant,"taskId":"task_1"})).0, 502);
    for invalid in [
        json!({"task":{"id":"task_1&target=other","status":{"state":"TASK_STATE_SUBMITTED"}}}),
        json!({"task":{"id":"task_1","status":{"state":"fake"}}}),
        json!({"message":{"role":"ROLE_USER","parts":[{"text":"hello"}]}}),
    ] {
        f.state.lock().unwrap().submitted = json!({"response":invalid});
        assert_eq!(post(f.addr, &send(&f.grant())), (502, json!({"error":"invalid_peer_reply"})));
    }
}

#[test]
fn stale_sessions_and_expired_profiles_cannot_recover_a_cached_receipt_or_read_tasks() {
    let f = Fixture::launch();
    f.state.lock().unwrap().expires = Some("2099-12-31T23:59:59.999Z");
    let grant = f.grant();
    let body = send(&grant);
    let read = json!({"peerId":ID,"grant":grant,"taskId":"task_1"});
    assert_eq!(post(f.addr, &body).0, 200);
    f.state.lock().unwrap().authenticated = false;
    assert_eq!(post(f.addr, &body).0, 401);
    assert_eq!(post(f.addr, &read).0, 401);
    f.state.lock().unwrap().authenticated = true;
    f.state.lock().unwrap().expires = Some("2000-01-01T00:00:00.000Z");
    assert_eq!(post(f.addr, &body).0, 409);
    assert_eq!(post(f.addr, &read).0, 409);
    assert_eq!(call(f.addr, "GET", AUTH, "").1["peers"][0]["available"], false);
    assert_eq!(f.state.lock().unwrap().sends.len(), 1);
    assert_eq!(f.state.lock().unwrap().reads, 0);
}
