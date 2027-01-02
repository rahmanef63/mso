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
