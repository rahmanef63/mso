use super::*;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::hmac;
use serde_json::json;

const SECRET: &str = "synthetic device listing test secret only";
const OWNER: &str = "eeeeeeeeeeeeeeee";
const REQUEST: &str = "dddddddddddddddd";
const EPOCH: &str = "fixture-epoch-0000";

fn cookie() -> String {
    let payload = json!({
        "device_id":OWNER,"issued_at":10,"expires_at":90,
        "cookie_scope":"host","cookie_epoch":EPOCH
    });
    let encoded = URL_SAFE_NO_PAD.encode(payload.to_string());
    let key = hmac::Key::new(hmac::HMAC_SHA256, SECRET.as_bytes());
    let sig = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("__Host-session={encoded}.{sig}")
}

fn record() -> Value {
    json!({
        "approved":{(OWNER):{"label":" --- Owner\t#1","approvedAt":10,"secretHash":"a".repeat(64)}},
        "pending":{(REQUEST):{"ip":"a".repeat(119)+"😀","extra":"private","secretHash":"a".repeat(64)}},
        "sessionPolicy":{"scope":"host","epoch":EPOCH,"changedAt":1,"private":true}
    })
}

fn answer(record: Value, now: u64) -> Option<DeviceList> {
    let snapshot = serde_json::from_value(record).ok()?;
    decide(snapshot, SECRET, Some(&cookie()), now)
}

#[test]
fn legacy_owner_and_pending_defaults_use_the_checked_generation() {
    let Some(DeviceList::Public(body)) = answer(record(), 30) else {
        panic!("expected public rows")
    };
    let text = String::from_utf8(body).unwrap();
    assert!(!text.contains("private") && !text.contains("secretHash") && !text.contains("extra"));
    assert!(text.contains(r#""label":"Owner 1","approvedAt":10,"role":"owner""#));
    assert!(text.contains(r#""firstSeen":30,"lastSeen":30"#));
    assert!(text.contains(r#"\ud83d","attempts":1"#));
}

#[test]
fn role_revocation_and_expiry_cannot_return_a_listing() {
    for change in [
        json!({"role":null}),
        json!({"role":"operator"}),
        json!({"role":"unknown"}),
        json!({"sessionsRevokedAt":10}),
        json!({"approvedAt":11}),
    ] {
        let mut data = record();
        data["approved"][OWNER] = change;
        assert!(matches!(answer(data, 30), Some(DeviceList::Forbidden)));
    }
    assert!(matches!(answer(record(), 90), Some(DeviceList::Forbidden)));
    let mut stale = record();
    stale["sessionPolicy"]["epoch"] = json!("other-epoch-0000");
    assert!(matches!(answer(stale, 30), Some(DeviceList::Forbidden)));
}

#[test]
fn malformed_generations_cannot_default_to_an_empty_list() {
    for field in ["approved", "pending", "sessionPolicy"] {
        let mut data = record();
        data[field] = json!([]);
        assert!(answer(data, 30).is_none());
    }
    let mut data = record();
    data["sessionPolicy"]["scope"] = json!("domain:example.test");
    assert!(answer(data, 30).is_none());
    let duplicate = format!(r#"{{"{OWNER}":{{}},"{OWNER}":{{}}}}"#);
    assert!(serde_json::from_str::<Rows>(&duplicate).is_err());
}

#[test]
fn pending_order_and_count_survive_without_write_time_pruning() {
    let mut data = record();
    data["pending"] = json!({});
    for i in 0..55 {
        data["pending"][format!("{i:016x}")] = json!({"attempts": 3.75});
    }
    let Some(DeviceList::Public(bytes)) = answer(data, 30) else {
        panic!("expected public rows")
    };
    let response: Value = serde_json::from_slice(&bytes).unwrap();
    let pending = response["pending"].as_object().unwrap();
    assert_eq!(pending.len(), 55);
    assert_eq!(pending["0000000000000001"]["attempts"], 3);
    let order: Rows =
        serde_json::from_str(r#"{"ffffeeeeffffeeee":{},"aaaaaaaaaaaaaaaa":{}}"#).unwrap();
    assert_eq!(order.ids, ["ffffeeeeffffeeee", "aaaaaaaaaaaaaaaa"]);
}

#[test]
fn access_distinguishes_missing_live_role_and_uncertain_authority() {
    let verify = |change: Value, secret| {
        let mut row = record();
        row["approved"][OWNER] = change;
        let mut snapshot = serde_json::from_value(row).unwrap();
        access(&mut snapshot, secret, Some(&cookie()), 30).map(|(_, role)| role)
    };
    for (role, expected) in [
        ("viewer", Role::Viewer),
        ("other", Role::Viewer),
        ("operator", Role::Operator),
        ("owner", Role::Owner),
    ] {
        assert_eq!(
            verify(json!({"role":role,"approvedAt":10}), SECRET),
            Some(Access::SignedIn(expected))
        );
    }
    assert_eq!(
        verify(json!({"approvedAt":10,"sessionsRevokedAt":10}), SECRET),
        Some(Access::Anonymous)
    );
    assert_eq!(
        verify(
            json!({"approvedAt":10}),
            "synthetic different secret for testing"
        ),
        None
    );
}
