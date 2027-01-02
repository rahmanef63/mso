use super::*;
use axum::http::HeaderValue;
use mso_shell_core::ownership::PACKAGES;

fn fixture() -> (Authority, UnixStream, BufReader<UnixStream>, HeaderMap) {
    let (input, writer) = UnixStream::pair().unwrap();
    let (output, reader) = UnixStream::pair().unwrap();
    let mut headers = HeaderMap::new();
    headers.insert(header::HOST, HeaderValue::from_static("localhost"));
    (
        Authority::new(input, output),
        writer,
        BufReader::new(reader),
        headers,
    )
}

#[tokio::test]
async fn invalid_or_lost_response_never_retries() {
    for reply in [
        "",
        "{",
        "{\"id\":2,\"status\":200}",
        "{\"id\":1,\"status\":200}",
        "{\"id\":1,\"status\":401,\"extra\":1}",
    ] {
        let (a, mut tx, mut rx, h) = fixture();
        let peer = async {
            let mut request = String::new();
            rx.read_line(&mut request).await.unwrap();
            if !reply.is_empty() {
                tx.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
            }
            tx.shutdown().await.unwrap();
        };
        let (result, _) = tokio::join!(a.decide(PACKAGES, &Method::GET, &h), peer);
        assert!(result.is_none());
        assert!(a.decide(PACKAGES, &Method::GET, &h).await.is_none());
        assert_eq!(
            rx.read_u8().await.unwrap_err().kind(),
            io::ErrorKind::UnexpectedEof
        );
    }
}

#[tokio::test(start_paused = true)]
async fn timeout_closes_the_channel_for_all_waiters() {
    let (a, _tx, _rx, h) = fixture();
    assert!(a.decide(PACKAGES, &Method::GET, &h).await.is_none());
    assert!(a.channel.lock().await.is_none());
}

#[tokio::test]
async fn cancellation_after_submission_poisons_only_this_pair() {
    let (a, _tx, mut rx, h) = fixture();
    let a = Arc::new(a);
    let copy = a.clone();
    let task = tokio::spawn(async move { copy.decide(PACKAGES, &Method::GET, &h).await });
    rx.read_line(&mut String::new()).await.unwrap();
    task.abort();
    assert!(task.await.is_err());
    assert!(a.channel.lock().await.is_none());
}

#[tokio::test]
async fn a_grant_cannot_authorize_a_second_request() {
    let (a, mut tx, mut rx, h) = fixture();
    let peer = async {
        let grant = b"{\"id\":1,\"status\":200,\"checkedAt\":\"2027-01-01T01:02:03.456Z\"}\n";
        for id in 1..=2 {
            let mut line = String::new();
            rx.read_line(&mut line).await.unwrap();
            let request: serde_json::Value = serde_json::from_str(&line).unwrap();
            assert_eq!(request["id"], id);
            assert_eq!(request["path"], PACKAGES);
            tx.write_all(grant).await.unwrap();
        }
    };
    let client = async {
        assert!(matches!(
            a.decide(PACKAGES, &Method::GET, &h).await,
            Some(Decision::Granted(_))
        ));
        assert!(a.decide(PACKAGES, &Method::GET, &h).await.is_none());
        assert!(a.channel.lock().await.is_none());
    };
    tokio::join!(peer, client);
}

#[tokio::test]
async fn a_missing_authority_is_a_refusal_without_native_marker() {
    let (a, tx, _rx, h) = fixture();
    drop(tx);
    let app = axum::Router::new()
        .route(PACKAGES, axum::routing::any(crate::packages::read))
        .with_state(Arc::new(a));
    for _ in 0..2 {
        let req = axum::http::Request::builder()
            .uri(PACKAGES)
            .header("host", &h[header::HOST])
            .body(axum::body::Body::empty())
            .unwrap();
        let response = tower::ServiceExt::oneshot(app.clone(), req).await.unwrap();
        assert_eq!(response.status(), 502);
        assert!(!response.headers().contains_key("x-mso-native-handler"));
    }
}

#[tokio::test]
async fn preflight_does_not_retry_or_accept_a_quota_grant() {
    for reply in [
        "",
        r#"{"id":1,"status":200,"checkedAt":"2027-01-01T01:02:03.456Z"}"#,
        r#"{"id":2,"kind":"error"}"#,
        r#"{"id":1,"kind":"allowed"}"#,
        r#"{"id":1,"kind":"allowed","origin":"*"}"#,
        r#"{"id":1,"kind":"forbidden","detail":"forged"}"#,
    ] {
        let (a, mut tx, mut rx, mut h) = fixture();
        h.insert(
            header::ORIGIN,
            HeaderValue::from_static("https://other.test"),
        );
        h.insert(header::COOKIE, HeaderValue::from_static("session=fixture"));
        h.insert(
            header::AUTHORIZATION,
            HeaderValue::from_static("Bearer fixture"),
        );
        h.insert("x-forwarded-proto", HeaderValue::from_static("invalid"));
        let peer = async {
            let mut line = String::new();
            rx.read_line(&mut line).await.unwrap();
            let request: serde_json::Value = serde_json::from_str(&line).unwrap();
            assert_eq!(
                request,
                serde_json::json!({
                    "id":1, "method":"OPTIONS", "path":"/mcp", "host":"localhost",
                    "origin":"https://other.test", "proto":"invalid"
                })
            );
            if !reply.is_empty() {
                tx.write_all(format!("{reply}\n").as_bytes()).await.unwrap();
            }
            tx.shutdown().await.unwrap();
            assert!(rx.read_u8().await.is_err());
        };
        let client = async {
            let a = Arc::new(a);
            for _ in 0..2 {
                let r = crate::paired_preflight::read(
                    axum::extract::State(a.clone()),
                    Method::OPTIONS,
                    "/mcp?x=fixture".parse().unwrap(),
                    h.clone(),
                )
                .await;
                assert_eq!(r.status(), 502);
                assert!(!r.headers().contains_key("x-mso-native-handler"));
            }
            assert!(a.channel.lock().await.is_none());
        };
        tokio::join!(peer, client);
    }
}
