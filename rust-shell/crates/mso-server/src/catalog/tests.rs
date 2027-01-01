use super::*;
use mso_session::SignedIn;
use serde_json::{json, Value};
use std::cell::Cell;

#[test]
fn rejects_positional_documents() {
    assert!(parse(br#"["urn:manef:app-catalog:v1",1,[]]"#).is_none());
}

fn fixture() -> Value {
    serde_json::from_str(include_str!("../../../../fixtures/app-catalog.json")).unwrap()
}

fn session(role: Role) -> Check {
    Check::SignedIn(SignedIn {
        role,
        device_id: "fixture".into(),
        device_label: "Test".into(),
    })
}

fn reply(bytes: Vec<u8>) -> Response {
    axum::http::Response::builder()
        .header("content-type", "Application/JSON; charset=utf-8")
        .body(bytes)
        .unwrap()
        .into()
}

fn valid() -> Option<Response> {
    Some(reply(serde_json::to_vec(&fixture()["document"]).unwrap()))
}

#[tokio::test]
async fn bun_timeline_tracks_last_success_even_after_repeated_failures() {
    let cache = Catalog::default();
    let origin = Instant::now();
    let calls = Cell::new(0u64);
    for point in fixture()["timeline"].as_array().unwrap() {
        let now = || origin + Duration::from_millis(point["ms"].as_u64().unwrap());
        let snapshot = cache
            .load_with(&session(Role::Owner), now, || async {
                calls.set(calls.get() + 1);
                match calls.get() {
                    1 | 5 => valid(),
                    2 => Some(reply(b"{}".to_vec())),
                    _ => None,
                }
            })
            .await
            .unwrap();
        let reply = super::http::respond(
            Ok(snapshot),
            None,
            mso_shell_core::ownership::APP_CATALOG.parse().unwrap(),
            Default::default(),
        )
        .await;
        assert_eq!(reply.status(), 200);
        assert_eq!(reply.headers()["x-mso-native-handler"], "app-catalog");
        assert_eq!(reply.headers()["content-type"], "application/json");
        let bytes = axum::body::to_bytes(reply.into_body(), MAX_BYTES * 2)
            .await
            .unwrap();
        let result: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(point["requests"], calls.get());
        assert_eq!(point["status"], result["status"]);
        if result["status"] == "unavailable" {
            assert_eq!(result["entries"], json!([]));
        } else {
            let mut expected = fixture()["document"]["entries"].clone();
            expected[1]["manifest"]["title"] = json!("Notes");
            expected[1]["manifest"]["publisher"] = json!("Example");
            assert_eq!(result["entries"], expected);
        }
    }
}

#[tokio::test]
async fn denied_before_fetch_or_cache_lookup() {
    let cache = Catalog::default();
    for warm in [false, true] {
        if warm {
            cache
                .load_with(&session(Role::Owner), Instant::now, || async { valid() })
                .await
                .unwrap();
        }
        for (user, error) in [
            (Check::SignedOut, Denied::Unauthorized),
            (Check::AskBun("unknown"), Denied::AskBun),
            (session(Role::Viewer), Denied::OwnerRequired),
            (session(Role::Operator), Denied::OwnerRequired),
        ] {
            let result = cache
                .load_with(
                    &user,
                    || panic!("cache consulted"),
                    || async { panic!("requested") },
                )
                .await;
            assert_eq!(result.err(), Some(error));
        }
    }
}

#[tokio::test]
async fn owners_share_one_failed_request_and_can_retry() {
    let cache = Catalog::default();
    let owner = session(Role::Owner);
    let calls = Cell::new(0);
    let request = || async {
        calls.set(calls.get() + 1);
        tokio::task::yield_now().await;
        None
    };
    let (a, b) = tokio::join!(
        cache.load_with(&owner, Instant::now, request),
        cache.load_with(&owner, Instant::now, request)
    );
    assert_eq!(calls.get(), 1);
    assert_eq!(a.unwrap().status, Status::Unavailable);
    assert_eq!(b.unwrap().status, Status::Unavailable);
    assert_eq!(
        cache
            .load_with(&owner, Instant::now, || async { valid() })
            .await
            .unwrap()
            .status,
        Status::Remote
    );
}

#[tokio::test]
async fn rejects_http_errors_redirects_wrong_mime_and_invalid_bytes() {
    let bytes = serde_json::to_vec(&fixture()["document"]).unwrap();
    for (code, mime) in [
        (302, "application/json"),
        (403, "application/json"),
        (200, "text/plain"),
    ] {
        let response = axum::http::Response::builder()
            .status(code)
            .header("content-type", mime)
            .body(bytes.clone())
            .unwrap();
        assert!(bounded(response.into()).await.is_none());
    }
    let mut body = vec![0xef, 0xbb, 0xbf];
    body.extend(bytes);
    body.resize(MAX_BYTES, b' ');
    assert!(bounded(reply(body.clone())).await.is_some());
    body.push(b' ');
    assert!(bounded(reply(body)).await.is_none());
    assert!(bounded(reply(vec![0xff])).await.is_none());
}

#[test]
fn rejects_unsupported_shapes_duplicate_ids_and_invalid_metadata() {
    let doc = fixture()["document"].clone();
    let manifest = &doc["entries"][1]["manifest"];
    let positional = Value::Array(
        [
            "schema",
            "schemaVersion",
            "id",
            "version",
            "title",
            "description",
            "publisher",
            "presentation",
        ]
        .iter()
        .map(|k| manifest[*k].clone())
        .collect(),
    );
    for (path, bad) in [
        ("/entries/1/manifest", positional),
        ("/entries/1/manifest/version", json!("1.2.3-01")),
        ("/entries/1/manifest/id", json!("hermes")),
        ("/entries/1/manifest/title", json!("💡".repeat(61))),
        ("/entries/1/manifest/publisher", json!("<script>")),
        ("/entries/0/id", json!("unlisted")),
        ("/entries/1/manifest/description", json!("a\nb")),
    ] {
        let mut input = doc.clone();
        *input.pointer_mut(path).unwrap() = bad;
        assert!(
            parse(&serde_json::to_vec(&input).unwrap()).is_none(),
            "{path}"
        );
    }
    for path in ["", "/entries/0", "/entries/1", "/entries/1/manifest"] {
        let mut input = doc.clone();
        input.pointer_mut(path).unwrap()["extra"] = json!(null);
        assert!(
            parse(&serde_json::to_vec(&input).unwrap()).is_none(),
            "{path}"
        );
    }
}

#[tokio::test(start_paused = true)]
async fn times_out_and_releases_the_pending_request() {
    let cache = Catalog::default();
    let owner = session(Role::Owner);
    let start = tokio::time::Instant::now();
    let result = cache
        .load_with(&owner, Instant::now, std::future::pending)
        .await
        .unwrap();
    assert_eq!(result.status, Status::Unavailable);
    assert_eq!(start.elapsed(), Duration::from_secs(4));
    let retry = cache
        .load_with(&owner, Instant::now, || async { valid() })
        .await
        .unwrap();
    assert_eq!(retry.status, Status::Remote);
}

#[test]
fn entry_count_is_bounded_even_when_the_ids_are_unique() {
    let mut doc = fixture()["document"].clone();
    let mut entries = Vec::new();
    for index in 0..33 {
        let mut item = doc["entries"][1].clone();
        item["manifest"]["id"] = json!(format!("app-{index}"));
        entries.push(item);
    }
    doc["entries"] = Value::Array(entries);
    assert!(parse(&serde_json::to_vec(&doc).unwrap()).is_none());
    doc["entries"].as_array_mut().unwrap().pop();
    assert_eq!(parse(&serde_json::to_vec(&doc).unwrap()).unwrap().len(), 32);
}
