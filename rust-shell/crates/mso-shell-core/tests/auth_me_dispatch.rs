//! The host asks its session handler first and sends what that declines to Bun.

use mso_shell_core::{
    assets::AssetRoot,
    managed::ManagedHostConfig,
    origin::parse_loopback_origin,
    proxy::ProxyResponse,
    server::{start_loopback_server_with, HostHandlers, ServerConfig},
};
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::sync::Arc;

fn send(addr: SocketAddr, request: &str) -> String {
    let mut conn = TcpStream::connect(addr).unwrap();
    write!(conn, "{request} HTTP/1.1\r\nHost: localhost\r\nCookie: session=fixture\r\n\r\n").unwrap();
    let mut response = String::new();
    conn.read_to_string(&mut response).unwrap();
    response
}

#[test]
fn a_declined_request_goes_to_bun() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let origin = parse_loopback_origin(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
    let assets = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests");
    let server = start_loopback_server_with(
        ServerConfig {
            port: 0,
            assets: AssetRoot::open(&assets).unwrap(),
            api_origin: Some(origin),
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        },
        HostHandlers {
            changelog: false,
            worker: None,
            peers: None,
            auth_me: Some(Arc::new(|request| {
                assert_eq!(request.cookie, Some("session=fixture"));
                request.target.ends_with("?here").then(|| ProxyResponse {
                    status: 200,
                    content_type: "application/json".into(),
                    extra_headers: Vec::new(),
                    body: b"{\"from\":\"rust\"}".to_vec(),
                })
            })),
            files: None,
        },
    )
    .unwrap();
    let bun = std::thread::spawn(move || {
        let (mut conn, _) = listener.accept().unwrap();
        let request = mso_shell_core::http::read_request(&mut conn, 0).unwrap();
        conn.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"from\":\"bun\"}").unwrap();
        (request.target, request.cookie)
    });

    assert!(send(server.addr(), "GET /api/auth/me?here").ends_with("{\"from\":\"rust\"}"));
    assert!(send(server.addr(), "GET /api/auth/me").ends_with("{\"from\":\"bun\"}"));
    assert_eq!(bun.join().unwrap(), ("/api/auth/me".into(), Some("session=fixture".into())));
}
