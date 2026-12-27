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
fn policy_follows_proxied_documents_and_errors_without_becoming_a_host_default() {
    // Use the viewer-specific value as a fixture. The actual viewer runs on a separate origin.
    let (server, requests) = host(
        "HTTP/1.1 200 OK\r\n\
         Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()\r\n\r\n",
    );
    let head = send(&server, "HEAD /integrations/embed HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    let forwarded = requests.recv_timeout(Duration::from_secs(2)).unwrap();
    assert!(forwarded.starts_with("HEAD /integrations/embed "));
    assert!(head.starts_with("HTTP/1.1 200 OK\r\n") && head.ends_with("\r\n\r\n"), "{head}");
    assert!(head.contains(
        "\r\nPermissions-Policy: camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=()\r\n"
    ));
    assert_eq!(head.to_ascii_lowercase().matches("permissions-policy:").count(), 1);

    let get = "GET /api/v1/temp-share/abc HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n";
    let (missing, _) =
        host("HTTP/1.1 404 Not Found\r\nPermissions-Policy: clipboard-write=()\r\n\r\nmissing");
    let out = send(&missing, get);
    assert!(out.starts_with("HTTP/1.1 404 Not Found\r\n") && out.ends_with("\r\n\r\nmissing"));
    assert!(out.contains("\r\nPermissions-Policy: clipboard-write=()\r\n"));
    let (plain, _) = host("HTTP/1.1 200 OK\r\n\r\nplain");
    let out = send(&plain, get);
    assert!(out.starts_with("HTTP/1.1 200 OK\r\n") && out.ends_with("\r\n\r\nplain"));
    assert!(!out.to_ascii_lowercase().contains("permissions-policy:"));
}

#[test]
fn both_host_modes_preserve_explicit_frame_and_permission_restrictions() {
    let (server, _) = host(
        "HTTP/1.1 200 OK\r\nContent-Security-Policy: sandbox\r\n\
         X-Frame-Options: SAMEORIGIN\r\nPermissions-Policy: clipboard-write=(self)\r\n\r\nok",
    );
    let api = send(&server, "GET /api/v1/temp-share/abc HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
    let managed = send(&server, "GET / HTTP/1.1\r\nHost: hermes.apps.example.test\r\n\r\n");
    for out in [&api, &managed] {
        assert!(out.starts_with("HTTP/1.1 200 OK\r\n") && out.ends_with("\r\n\r\nok"));
        assert!(out.contains("\r\nContent-Security-Policy: sandbox\r\n"));
    }
    assert!(api.contains("\r\nPermissions-Policy: clipboard-write=(self)\r\n"));
    assert!(api.contains("\r\nX-Frame-Options: SAMEORIGIN\r\n"));
    assert!(managed.contains("\r\nPermissions-Policy: clipboard-write=(self)\r\n"));
    assert!(managed.contains("\r\nX-Frame-Options: SAMEORIGIN\r\n"));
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

#[test]
fn managed_requests_refuse_ambiguous_fields_before_dispatch() {
    let (server, seen) = host("HTTP/1.1 200 OK\r\n\r\n");
    for field in ["Cookie", "Origin", "Sec-Fetch-Dest", "Sec-Fetch-Site", "Authorization", "X-Hermes-Session-Token", "X-T3-Orchestration-Protocol"] {
        let request = format!("POST /__mso_app_auth HTTP/1.1\r\nHost: hermes.apps.example.test\r\n{field}: a\r\n{field}: b\r\nContent-Length: 0\r\n\r\n");
        assert!(send(&server, &request).starts_with("HTTP/1.1 400"), "{field}");
    }
    assert!(seen.try_recv().is_err());
}
