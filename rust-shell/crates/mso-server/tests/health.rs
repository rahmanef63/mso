use std::sync::Arc;

use axum::{
    body::Body,
    http::{header, Request, StatusCode},
};
use http_body_util::BodyExt;
use mso_server::{
    app,
    config::{package_version, RuntimeInfo},
};
use mso_session::SessionSource;
use tower::ServiceExt;

fn runtime(pairs: &[(&str, &str)]) -> Arc<RuntimeInfo> {
    let owned: Vec<(String, String)> = pairs
        .iter()
        .map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
        .collect();
    Arc::new(RuntimeInfo::from_lookup(move |key| {
        owned
            .iter()
            .find(|(name, _)| name == key)
            .map(|(_, value)| value.clone())
    }))
}

fn no_sessions() -> Arc<SessionSource> {
    let state = std::path::Path::new("/nonexistent");
    Arc::new(SessionSource::new(state, None, |_| None))
}

async fn get(info: Arc<RuntimeInfo>, path: &str) -> (StatusCode, Option<String>, String) {
    let response = app(info, None, no_sessions())
        .oneshot(Request::get(path).body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let cache = response
        .headers()
        .get(header::CACHE_CONTROL)
        .map(|value| value.to_str().unwrap().to_owned());
    let bytes = response.into_body().collect().await.unwrap().to_bytes();
    (status, cache, String::from_utf8(bytes.to_vec()).unwrap())
}

#[tokio::test]
async fn health_keeps_the_bun_keys_and_order() {
    let (status, cache, body) = get(runtime(&[]), "/api/health").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(cache.as_deref(), Some("no-store"));
    let prefix = r#"{"status":"ok","service":"mso","buildId":"dev","buildSha":null,"runtimeInstanceId":null,"uptime":"#;
    assert!(body.starts_with(prefix), "{body}");
    let version = format!(r#","version":"{}"}}"#, package_version());
    assert!(body.ends_with(&version), "{body}");
}

#[tokio::test]
async fn health_reads_build_values_and_treats_empty_as_unset() {
    let info = runtime(&[
        ("NEXT_PUBLIC_BUILD_ID", ""),
        ("NEXT_PUBLIC_COMMIT_SHA", "abc123"),
        ("MSO_RUNTIME_INSTANCE_ID", "instance-1"),
    ]);
    let (_, _, body) = get(info, "/api/health").await;
    assert!(
        body.contains(r#""buildId":"dev","buildSha":"abc123","runtimeInstanceId":"instance-1""#),
        "{body}"
    );
}

#[tokio::test]
async fn demo_health_hides_uptime() {
    let info = runtime(&[("NEXT_PUBLIC_OS_DEMO", "1"), ("NEXT_PUBLIC_BUILD_ID", "b1")]);
    let (status, _, body) = get(info, "/api/health").await;
    assert_eq!(status, StatusCode::OK);
    let expected = format!(
        r#"{{"status":"ok","service":"mso","buildId":"b1","buildSha":null,"runtimeInstanceId":null,"version":"{}","demo":true}}"#,
        package_version()
    );
    assert_eq!(body, expected);
}

#[tokio::test]
async fn unported_paths_say_bun_still_owns_them() {
    let (status, cache, body) = get(runtime(&[]), "/api/v1/fs/read").await;
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(cache.as_deref(), Some("no-store"));
    assert!(body.contains(r#""error":"not_ported""#), "{body}");
    assert!(body.contains(r#""owner":"bun""#), "{body}");
}
