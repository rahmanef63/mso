use mso_shell_core::{
    assets::AssetRoot,
    managed::ManagedHostConfig,
    origin::{parse_loopback_origin, HostOrigin},
    server::{start_loopback_server, RunningServer, ServerConfig},
};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

const ROUTES: [&str; 6] = [
    "/api/v1/sys/stats",
    "/api/v1/sys/processes",
    "/api/v1/fs/list",
    "/api/v1/fs/read",
    "/api/v1/fs/search",
    "/api/v1/fs/usage",
];

fn server(api_origin: Option<HostOrigin>) -> RunningServer {
    let assets = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests");
    start_loopback_server(ServerConfig {
        port: 0,
        assets: AssetRoot::open(&assets).unwrap(),
        api_origin,
        managed_hosts: ManagedHostConfig::default(),
        native_metrics: true,
        native_fs_root: Some(assets),
    })
    .unwrap()
}

fn request(server: &RunningServer, path: &str) -> String {
    let mut conn = TcpStream::connect(server.addr()).unwrap();
    conn.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    write!(conn, "GET {path}?path=fixture HTTP/1.1\r\nHost: localhost\r\nCookie: session=fixture\r\nAuthorization: Bearer ignored\r\nX-MSO-Native-Authorized: {path}\r\n\r\n").unwrap();
    let mut response = String::new();
    conn.read_to_string(&mut response).unwrap();
    response
}

fn assert_denied(response: &str, status: u16) {
    assert!(response.starts_with(&format!("HTTP/1.1 {status} ")));
    assert!(response.contains("Cache-Control: no-store\r\n"));
    assert!(!response.contains("X-MSO-Native-Handler"));
    assert!(!response.contains("Set-Cookie"));
}

#[test]
fn native_routes_require_a_live_backend() {
    let srv = server(None);
    for path in ROUTES {
        assert_denied(&request(&srv, path), 503);
    }
}

#[test]
fn every_native_read_requires_a_fresh_route_specific_approval() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = parse_loopback_origin(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let srv = server(Some(origin));
    let auth = std::thread::spawn(move || {
        for path in ROUTES {
            for status in [401, 403] {
                let (mut conn, _) = listener.accept().unwrap();
                let req = mso_shell_core::http::read_request(&mut conn, 0).unwrap();
                assert_eq!(req.target, "/api/auth/me");
                assert_eq!(req.cookie.as_deref(), Some("session=fixture"));
                assert_eq!(req.authorization, None);
                write!(conn, "HTTP/1.1 {status} Denied\r\nSet-Cookie: test=no\r\nX-MSO-Native-Authorized: {path}\r\n\r\n").unwrap();
            }
        }
    });
    for path in ROUTES {
        for status in [401, 403] {
            assert_denied(&request(&srv, path), status);
        }
    }
    auth.join().unwrap();
}

#[test]
fn oversized_approval_is_unavailable() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = parse_loopback_origin(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let srv = server(Some(origin));
    let auth = std::thread::spawn(move || {
        let (mut conn, _) = listener.accept().unwrap();
        mso_shell_core::http::read_request(&mut conn, 0).unwrap();
        let padding = "a".repeat(8192);
        // The reader rejects an incomplete header at 8192 bytes. Send the
        // terminator in the same buffer so a slow writer cannot race its close.
        let reply = format!(
            "HTTP/1.1 204 No Content\r\nX-MSO-Native-Authorized: /api/v1/sys/stats\r\nExtra: {padding}\r\n\r\n"
        );
        conn.write_all(reply.as_bytes()).unwrap();
    });
    assert_denied(&request(&srv, ROUTES[0]), 503);
    auth.join().unwrap();
}
