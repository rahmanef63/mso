use super::*;
fn get(msg: &str, method: &str) -> Result<ProxyResponse, &'static str> {
    receive(
        &mut msg.as_bytes(),
        method,
        UpstreamMode::ManagedApp("orca", None),
    )
}
#[test]
fn accepts_complete_response_without_reading_again() {
    struct OneRead(bool);
    impl Read for OneRead {
        fn read(&mut self, d: &mut [u8]) -> io::Result<usize> {
            assert!(!self.0);
            self.0 = true;
            (&b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ndone"[..]).read(d)
        }
    }
    let r = receive(
        &mut OneRead(false),
        "GET",
        UpstreamMode::ManagedApp("orca", None),
    )
    .unwrap();
    assert_eq!(r.body, b"done");
}
#[test]
fn retains_failure_reasons() {
    let large = "HTTP/1.1 200 OK\r\nContent-Length: 9999999\r\n\r\n";
    assert_eq!(get(large, "GET").err(), Some(OVERSIZED));
    assert_eq!(get("truncated", "GET").err(), Some(MALFORMED));
    struct Timeout;
    impl Read for Timeout {
        fn read(&mut self, _: &mut [u8]) -> io::Result<usize> {
            Err(io::ErrorKind::TimedOut.into())
        }
    }
    assert_eq!(
        receive(&mut Timeout, "GET", UpstreamMode::ManagedApp("t3", None)).err(),
        Some(READ_FAILED)
    );
}
#[test]
fn requires_unambiguous_complete_responses() {
    for fields in [
        "Content-Length: 2",
        "Content-Length: 0",
        "Content-Length: 1\r\nContent-Length: 1",
        "Transfer-Encoding: chunked\r\nContent-Length: 1",
        "Transfer-Encoding: notchunked",
        "Invalid name: 1",
        "X-Value: a\nb",
        "Content-Length: 99999999",
    ] {
        assert!(get(&format!("HTTP/1.1 200 OK\r\n{fields}\r\n\r\nx"), "GET").is_err());
    }
    for (method, status) in [("HEAD", 200), ("GET", 304), ("POST", 204)] {
        let wire = format!("HTTP/1.1 {status} OK\r\nContent-Length: 5\r\n\r\n");
        assert!(get(&wire, method).unwrap().body.is_empty());
    }
}
