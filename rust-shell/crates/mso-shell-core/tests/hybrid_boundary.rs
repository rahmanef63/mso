//! What crosses the Rust host in each direction: request framing and paths going to Bun,
//! and the protective response headers coming back.
use mso_shell_core::{
    assets::AssetRoot,
    managed::ManagedHostConfig,
    origin::parse_loopback_origin,
    server::{start_loopback_server, RunningServer, ServerConfig},
};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{channel, Receiver};
use std::time::Duration;

/// A host in front of an upstream that answers every request with `reply`.
fn host(reply: &'static str) -> (RunningServer, Receiver<String>) {
    let upstream = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", upstream.local_addr().unwrap());
    let (seen, requests) = channel();
    std::thread::spawn(move || {
        for stream in upstream.incoming() {
            let mut stream = stream.unwrap();
            let mut buf = [0; 4096];
            let n = stream.read(&mut buf).unwrap();
            let _ = seen.send(String::from_utf8_lossy(&buf[..n]).into_owned());
            let _ = stream.write_all(reply.as_bytes());
        }
    });
    let root = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests");
    let server = start_loopback_server(ServerConfig {
        port: 0,
        assets: AssetRoot::open(&root).unwrap(),
        api_origin: Some(parse_loopback_origin(&url).unwrap()),
        managed_hosts: ManagedHostConfig::from_template(Some("{id}.apps.example.test")),
        native_metrics: false,
        native_fs_root: None,
    })
    .unwrap();
    (server, requests)
}

fn send(server: &RunningServer, request: &str) -> String {
    let mut client = TcpStream::connect(server.addr()).unwrap();
    client.set_read_timeout(Some(Duration::from_secs(8))).unwrap();
    client.write_all(request.as_bytes()).unwrap();
    let mut out = String::new();
    let _ = client.read_to_string(&mut out);
    out
}

#[test]
fn protective_headers_from_bun_reach_the_browser() {
    let (server, _requests) = host(
        "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n\
         Content-Security-Policy: default-src 'none'; sandbox\r\n\
         Content-Disposition: attachment; filename=\"a.html\"\r\n\
         X-Frame-Options: SAMEORIGIN\r\nRetry-After: 60\r\nServer: private\r\n\r\n<script>1</script>",
    );
    let out = send(&server, "GET /api/v1/temp-share/abc HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    for wanted in [
        "Content-Security-Policy: default-src 'none'; sandbox\r\n",
        "Content-Disposition: attachment; filename=\"a.html\"\r\n",
        "X-Frame-Options: SAMEORIGIN\r\n",
        "Retry-After: 60\r\n",
    ] {
        assert!(out.contains(wanted), "missing {wanted:?} in {out}");
    }
    assert_eq!(out.matches("X-Frame-Options").count(), 1, "{out}");
    assert!(!out.contains("Server:"));
}

#[test]
fn a_redirect_keeps_its_location() {
    let (server, _requests) =
        host("HTTP/1.1 303 See Other\r\nLocation: https://mso.example.test/integrations?google=retry\r\n\r\n");
    let out = send(
        &server,
        "GET /api/integrations/google/callback?code=x HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n",
    );
    assert!(out.starts_with("HTTP/1.1 303 See Other\r\n"), "{out}");
    assert!(out.contains("Location: https://mso.example.test/integrations?google=retry\r\n"), "{out}");
}

/// Bun parses the target as a URL, where `%2e%2e` is `..`, so an allowlisted prefix could
/// reach a route that this host deliberately leaves out.
#[test]
fn dot_segments_never_reach_the_upstream() {
    let (server, requests) = host("HTTP/1.1 200 OK\r\n\r\nreached");
    for (host, path) in [
        ("127.0.0.1", "/api/v1/managed-apps/%2e%2e/exec/run"),
        ("127.0.0.1", "/api/v1/managed-apps/.%2E/exec/run"),
        ("127.0.0.1", "/api/v1/managed-apps/../exec/run"),
        ("hermes.apps.example.test", "/../../../exec/run"),
        ("hermes.apps.example.test", "/%2E%2e/%2e%2e/%2e%2e/exec/run"),
        ("hermes.apps.example.test", "/..\\..\\..\\exec/run"),
    ] {
        let out = send(&server, &format!("GET {path} HTTP/1.1\r\nHost: {host}\r\n\r\n"));
        assert!(out.starts_with("HTTP/1.1 404"), "{path}: {out}");
        let ws = format!(
            "GET {path} HTTP/1.1\r\nHost: {host}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"
        );
        assert!(send(&server, &ws).starts_with("HTTP/1.1 404"), "ws {path}");
    }
    let ws = "GET /api/v1/term/%2e%2e/x HTTP/1.1\r\nHost: 127.0.0.1\r\nUpgrade: websocket\r\n\r\n";
    assert!(send(&server, ws).starts_with("HTTP/1.1 404"));
    assert!(requests.try_recv().is_err(), "a request reached the upstream");
    let ok = "GET /api/v1/managed-apps/hermes/proxy/a.b/.x%2ey HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
    assert!(send(&server, ok).ends_with("reached"));
}

#[test]
fn ambiguous_request_framing_is_refused() {
    let (server, requests) = host("HTTP/1.1 200 OK\r\n\r\nreached");
    for bad in [
        "Content-Length: 2\r\nContent-Length: 40\r\n",
        "Content-Length: +2\r\n",
        "Content-Length : 2\r\n",
        "Content-Length: 2\r\n Transfer-Encoding: chunked\r\n",
        "Content-Length: 2\r\nX-Junk\r\n",
        "Content-Length: 2\r\nCookie: a=b\nTransfer-Encoding: chunked\r\n",
        "Content-Length: 2\r\nHost: other.example.test\r\n",
        "Transfer-Encoding: chunked\r\n",
    ] {
        let out = send(
            &server,
            &format!(
                "POST /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\n{bad}\r\n{{}}"
            ),
        );
        assert!(out.starts_with("HTTP/1.1 400"), "{bad:?}: {out}");
    }
    assert!(requests.try_recv().is_err(), "a request reached the upstream");
}

/// The chunk size overflowed `size + 2`: the handler thread died and never gave its
/// connection slot back, so 64 such answers left the host replying "busy" for good.
#[test]
fn an_impossible_chunk_size_is_a_bad_gateway() {
    let (server, _requests) = host(
        "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\nffffffffffffffff\r\nx\r\n0\r\n\r\n",
    );
    for _ in 0..70 {
        let out = send(&server, "GET /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(out.starts_with("HTTP/1.1 502"), "{out:?}");
    }
}
