use mso_shell_core::{
    assets::AssetRoot,
    managed::ManagedHostConfig,
    origin::parse_loopback_origin,
    server::{start_loopback_server, RunningServer, ServerConfig},
};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

const ROUTING: &str = "mCp-Protocol-VERSION: 2026-07-28\r\nMCP-method: tools/call\r\n\
                       mcp-NAME: =?base64?d2VhdGhlcg==?=\r\n";
const BODY: &str = r#"{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"weather","_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}"#;

fn proxy() -> (RunningServer, TcpListener) {
    let upstream = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", upstream.local_addr().unwrap());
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
    (server, upstream)
}

fn send(srv: &RunningServer, host: &str, path: &str, headers: &str) -> String {
    let mut client = TcpStream::connect(srv.addr()).unwrap();
    client.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    // Buffer the headers and body together. The server rejects duplicate
    // routing headers before reading the body and can close immediately.
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: {host}\r\nOrigin: http://{host}\r\n{headers}Content-Type: application/json\r\n\
         Content-Length: {}\r\n\r\n{BODY}",
        BODY.len()
    );
    client.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    client.read_to_string(&mut response).unwrap();
    response
}

fn capture(host: &str, path: &str, headers: &str) -> String {
    let (srv, upstream) = proxy();
    let peer = std::thread::spawn(move || {
        let (mut stream, _) = upstream.accept().unwrap();
        stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        let mut reader = BufReader::new(&stream);
        let mut head = String::new();
        while !head.ends_with("\r\n\r\n") {
            assert_ne!(reader.read_line(&mut head).unwrap(), 0);
        }
        let mut body = vec![0; BODY.len()];
        reader.read_exact(&mut body).unwrap();
        assert_eq!(body, BODY.as_bytes());
        stream.write_all(b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\n{}").unwrap();
        head
    });
    let response = send(&srv, host, path, headers);
    assert!(response.starts_with("HTTP/1.1 200 "), "{host} {path} {response}");
    peer.join().unwrap()
}

#[test]
fn forwards_only_the_routing_headers_to_mcp_including_query_strings() {
    let headers = format!("{ROUTING}Mcp-Unlisted: ignored\r\n");
    let head = capture("localhost", "/mcp?source=fixture", &headers);
    assert!(head.starts_with("POST /mcp?source=fixture HTTP/1.1\r\n"));
    assert!(head.contains("\r\nMCP-Protocol-Version: 2026-07-28\r\n"));
    assert!(head.contains("\r\nMcp-Method: tools/call\r\n"));
    assert!(head.contains("\r\nMcp-Name: =?base64?d2VhdGhlcg==?=\r\n"));
    assert!(!head.to_ascii_lowercase().contains("mcp-unlisted"));
}

#[test]
fn leaves_mismatches_and_absent_headers_for_bun_to_validate() {
    let no_headers = capture("localhost", "/mcp", "");
    assert!(!no_headers.to_ascii_lowercase().contains("\r\nmcp-"));
    let head = capture("localhost", "/mcp", "MCP-Protocol-Version: 2025-06-18\r\n");
    assert!(head.contains("\r\nMCP-Protocol-Version: 2025-06-18\r\n"));
    assert!(!head.to_ascii_lowercase().contains("mcp-method:"));
    assert!(!head.to_ascii_lowercase().contains("mcp-name:"));
}

#[test]
fn never_leaks_mcp_routing_to_other_protocols_or_managed_apps() {
    for (host, path) in [
        ("localhost", "/oauth/token"),
        ("localhost", "/api/auth/login"),
        ("hermes.apps.example.test", "/mcp"),
    ] {
        let head = capture(host, path, ROUTING);
        assert!(!head.to_ascii_lowercase().contains("\r\nmcp-"), "{host} {path}");
    }
}

#[test]
fn preserves_only_the_mcp_method_refusals_from_bun() {
    for (method, target, allow, forwarded) in [
        ("GET", "/mcp?fixture=1", "POST", true),
        ("DELETE", "/mcp", "POST, GET", true),
        ("GET", "/mcp", "POST, PATCH", false),
        ("GET", "/api/health", "POST", false),
    ] {
        let (srv, upstream) = proxy();
        let peer = std::thread::spawn(move || {
            let (mut stream, _) = upstream.accept().unwrap();
            stream.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
            let mut reader = BufReader::new(&stream);
            let mut head = String::new();
            while !head.ends_with("\r\n\r\n") {
                assert_ne!(reader.read_line(&mut head).unwrap(), 0);
            }
            assert!(head.starts_with(&format!("{method} {target} ")));
            if target.starts_with("/mcp") {
                assert!(head.contains("\r\nMCP-Protocol-Version: 2026-07-28\r\n"));
            }
            write!(stream, "HTTP/1.1 405 Method Not Allowed\r\nallow: {allow}\r\nContent-Length: 0\r\n\r\n").unwrap();
        });
        let mut client = TcpStream::connect(srv.addr()).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
        write!(client, "{method} {target} HTTP/1.1\r\nHost: localhost\r\nMCP-Protocol-Version: 2026-07-28\r\n\r\n").unwrap();
        let mut response = String::new();
        client.read_to_string(&mut response).unwrap();
        assert!(response.starts_with("HTTP/1.1 405 "));
        assert_eq!(response.contains(&format!("\r\nAllow: {allow}\r\n")), forwarded);
        peer.join().unwrap();
    }
}

#[test]
fn rejects_ambiguous_mcp_routing_before_contacting_bun() {
    let (srv, upstream) = proxy();
    for extra in [
        "Mcp-Protocol-Version: 2025-06-18",
        "Mcp-Method: tools/list",
        "Mcp-Name: other",
    ] {
        let response = send(&srv, "localhost", "/mcp", &format!("{ROUTING}{extra}\r\n"));
        assert!(response.starts_with("HTTP/1.1 400 "));
    }
    upstream.set_nonblocking(true).unwrap();
    assert_eq!(upstream.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
}
