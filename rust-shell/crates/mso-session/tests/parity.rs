//! The cases of `fixtures/auth-me-parity.json`. `lib/auth/auth-me-parity-fixture.test.ts`
//! sends the same ones through the Bun handler, so neither side can drift alone.

use std::path::{Path, PathBuf};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use mso_session::{check, Check, SessionSource};
use ring::hmac;
use serde_json::{json, Value};

fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/auth-me-parity.json")).unwrap()
}

fn sign(payload: &str, secret: &str) -> String {
    let encoded = URL_SAFE_NO_PAD.encode(payload);
    let key = hmac::Key::new(hmac::HMAC_SHA256, secret.as_bytes());
    let signature = URL_SAFE_NO_PAD.encode(hmac::sign(&key, encoded.as_bytes()));
    format!("{encoded}.{signature}")
}

/// Replaces `{name}` and `{name!damage}` with tokens.
fn cookie(template: &str, fixture: &Value) -> String {
    let secret = fixture["secret"].as_str().unwrap();
    let mut out = String::new();
    let mut rest = template;
    while let Some((before, after)) = rest.split_once('{') {
        let (name, tail) = after.split_once('}').unwrap();
        let (name, damage) = name.split_once('!').unwrap_or((name, ""));
        let payload = |name: &str| fixture["payloads"][name].as_str().unwrap().to_owned();
        let token = sign(&payload(name), secret);
        out += before;
        out += &match damage {
            "" => token,
            "other" => sign(&payload(name), &format!("{secret}-other")),
            "swapped" => {
                let signature = token.split_once('.').unwrap().1;
                format!(
                    "{}.{signature}",
                    URL_SAFE_NO_PAD.encode(payload("operator"))
                )
            }
            "cut" => token[..token.len() - 1].to_owned(),
            "encoded" => token.replace('.', "%2E"),
            other => panic!("unknown damage {other}"),
        };
        rest = tail;
    }
    out + rest
}

fn home(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("mso-session-{}-{name}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn source(state: &Path, secret: &str) -> SessionSource {
    let secret = secret.to_owned();
    SessionSource::new(state, None, move |name| {
        (name == "OS_SESSION_SECRET").then(|| secret.clone())
    })
}

fn body(answer: Check) -> Value {
    match answer {
        Check::SignedIn(user) => json!({
            "authenticated": true, "deviceId": user.device_id,
            "deviceLabel": user.device_label, "role": user.role.as_str(),
        }),
        Check::SignedOut => {
            json!({ "authenticated": false, "deviceId": null, "deviceLabel": null, "role": null })
        }
        Check::AskBun(_) => json!("bun"),
    }
}

#[test]
fn answers_like_bun_or_asks_it() {
    let fixture = fixture();
    let state = home("cases");
    std::fs::write(
        state.join("auth-devices.json"),
        fixture["store"].to_string(),
    )
    .unwrap();
    let source = source(&state, fixture["secret"].as_str().unwrap());
    let now = fixture["now"].as_f64().unwrap();
    for case in fixture["cases"].as_array().unwrap() {
        let header = cookie(case["cookie"].as_str().unwrap(), &fixture);
        let expected = case.get("rust").unwrap_or(&case["expected"]);
        assert_eq!(
            &body(check(&source, Some("localhost"), Some(&header), now)),
            expected,
            "{}",
            case["name"]
        );
    }
    std::fs::remove_dir_all(state).unwrap();
}

#[test]
fn leaves_a_store_that_bun_would_refuse_or_change_to_bun() {
    let fixture = fixture();
    let state = home("stores");
    let file = state.join("auth-devices.json");
    let source = source(&state, fixture["secret"].as_str().unwrap());
    let now = fixture["now"].as_f64().unwrap();
    let owner = cookie("__Host-session={owner}", &fixture);
    let ask = |header: &str| body(check(&source, Some("localhost"), Some(header), now));
    for store in fixture["storesForBun"].as_array().unwrap() {
        match store["text"].as_str() {
            Some(text) => std::fs::write(&file, text).unwrap(),
            None => assert!(!file.exists()),
        }
        for header in ["", &owner] {
            assert_eq!(ask(header), json!("bun"), "{}", store["name"]);
        }
        assert!(source.unavailable().is_some());
    }
    for store in fixture["storesRustReads"].as_array().unwrap() {
        std::fs::write(&file, store["text"].as_str().unwrap()).unwrap();
        assert_eq!(ask(&owner), store["expected"], "{}", store["name"]);
        assert!(source.unavailable().is_none());
    }
    std::fs::remove_dir_all(state).unwrap();
}
