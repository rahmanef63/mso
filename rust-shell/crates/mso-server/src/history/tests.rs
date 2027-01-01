use super::{entries::select, History, ACTIVITY, AUDIT};
use crate::routes::{owner_of, Owner};
use serde_json::{json, Value};

#[test]
fn only_exact_history_reads_are_owned() {
    for path in [ACTIVITY, AUDIT] {
        assert_eq!(owner_of(path), Owner::Rust);
        assert_eq!(owner_of(&format!("{path}/extra")), Owner::Bun);
        assert_eq!(
            mso_shell_core::proxy::match_route_policy(path)
                .unwrap()
                .methods,
            &["GET"]
        );
    }
    assert_eq!(owner_of("/api/mcp/tokens"), Owner::Bun);
}

#[test]
fn audit_filters_after_the_two_hundred_record_window() {
    let row = r#"{"action":"fs.read","actor":"old"}"#;
    let raw = format!(
        "{row}\n{}",
        "{\"action\":\"fs.write\",\"actor\":null}\n".repeat(200)
    );
    let get =
        |q| serde_json::from_slice::<Value>(&select(History::Audit, q, &raw).unwrap()).unwrap();
    assert_eq!(get("actor=old")["entries"], json!([]));
    assert_eq!(
        get("actor=old&prefix=fs%2Eread")["entries"][0]["actor"],
        "old"
    );
    assert_eq!(get("limit=0")["entries"].as_array().unwrap().len(), 50);
}

#[test]
fn audit_preserves_metadata_order_and_skips_partial_records() {
    let row = r#"{"action":"fs.read","meta":{"z":1,"a":true}}"#;
    let body = select(History::Audit, "", &format!("{row}\n{{\"action\":")).unwrap();
    assert_eq!(body, format!(r#"{{"entries":[{row}]}}"#).as_bytes());
    assert!(select(
        History::Audit,
        "",
        r#"{"action":"read","meta":{"nested":[]}}"#
    )
    .is_none());
}

#[test]
fn activity_is_projected_and_noncanonical_metadata_needs_bun() {
    let mut record = json!({"id":"i1","tool":"files.list","state":"started","ts":"2024-02-29T12:34:56.001Z","request":"discard","actor":null});
    let get = |v: &Value| select(History::Activity, "", &v.to_string());
    assert_eq!(get(&record).unwrap(),br#"{"entries":[{"id":"i1","tool":"files.list","state":"started","ts":"2024-02-29T12:34:56.001Z"}]}"#);
    for field in [
        "password=sample",
        "Bearer sample",
        "opaque\nvalue",
        &"a".repeat(48),
        &"x".repeat(181),
    ] {
        record["detail"] = json!(field);
        assert!(get(&record).is_none());
    }
    record["detail"] = json!("ok");
    record["ts"] = json!("2025-02-29T12:34:56.000Z");
    assert!(get(&record).is_none());
}

#[cfg(target_os = "linux")]
#[test]
fn private_logs_use_pinned_directories_and_do_not_follow_links() {
    use super::store::read_at;
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
    };
    let tmp = std::env::temp_dir().canonicalize().unwrap().join(format!(
        "mso-history-{}-{}",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    fs::create_dir(&tmp).unwrap();
    let dir = tmp.join(".mso");
    fs::create_dir(&dir).unwrap();
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).unwrap();
    let read = || read_at(&tmp, History::Activity);
    assert_eq!(read().as_deref(), Some(""));
    let file = dir.join("mcp-activity.log");
    fs::write(&file, "private").unwrap();
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    assert_eq!(read().as_deref(), Some("private"));
    fs::set_permissions(&file, fs::Permissions::from_mode(0o644)).unwrap();
    assert!(read().is_none());
    fs::set_permissions(&file, fs::Permissions::from_mode(0o600)).unwrap();
    fs::hard_link(&file, dir.join("alias")).unwrap();
    assert!(read().is_none());
    fs::remove_file(dir.join("alias")).unwrap();
    symlink(&file, dir.join("audit.log")).unwrap();
    assert!(read_at(&tmp, History::Audit).is_none());
    symlink(&tmp, tmp.join("link")).unwrap();
    assert!(read_at(&tmp.join("link"), History::Activity).is_none());
    fs::set_permissions(&dir, fs::Permissions::from_mode(0o777)).unwrap();
    assert!(read().is_none());
    fs::remove_dir_all(tmp).unwrap();
}

#[tokio::test]
async fn unknown_session_cannot_read_either_log_without_bun() {
    use axum::{
        body::Body,
        http::{Request, StatusCode},
    };
    use std::sync::Arc;
    use tower::ServiceExt;
    let server = crate::app(
        Arc::new(crate::config::RuntimeInfo::from_lookup(|_| None)),
        None,
        Arc::new(mso_session::SessionSource::new(
            std::path::Path::new("/missing"),
            None,
            |_| None,
        )),
    );
    for path in [AUDIT, ACTIVITY] {
        let response = server
            .clone()
            .oneshot(
                Request::builder()
                    .uri(path)
                    .header("Cookie", "session=invalid")
                    .body(Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(response.status(), StatusCode::BAD_GATEWAY);
        assert!(!response.headers().contains_key("x-mso-native-handler"));
    }
}
