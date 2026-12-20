use mso_shell_core::{
    assets::AssetRoot,
    http::read_request,
    managed::ManagedHostConfig,
    origin::parse_loopback_origin,
    server::{start_loopback_server, RunningServer, ServerConfig},
};
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::time::Duration;

const SETUP: &str = "/api/integrations/setup";
const ORIGIN: &str = "https://mso.example.test";
const SAVE: &str = r#"{"action":"save","values":{"apiToken":"fixture"}}"#;

fn proxy() -> (RunningServer, TcpListener) {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let assets = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("tests");
    let server = start_loopback_server(ServerConfig {
        port: 0,
        assets: AssetRoot::open(&assets).unwrap(),
        api_origin: Some(parse_loopback_origin(&url).unwrap()),
        managed_hosts: ManagedHostConfig::default(),
        native_metrics: false,
        native_fs_root: None,
    })
    .unwrap();
    (server, listener)
}

fn post(server: &RunningServer, path: &str, headers: &str, body: &str) -> String {
    let mut conn = TcpStream::connect(server.addr()).unwrap();
    conn.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    write!(
        conn,
        "POST {path} HTTP/1.1\r\nHost: mso.example.test\r\nOrigin: {ORIGIN}\r\n{headers}\
        Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    )
    .unwrap();
    let mut response = String::new();
    conn.read_to_string(&mut response).unwrap();
    response
}

#[test]
fn standalone_schema_and_submit_preserve_only_the_setup_capability() {
    let (server, upstream) = proxy();
    let bearer = format!("Bearer {}_-9", "aB".repeat(20));
    let header = format!("aUtHoRiZaTiOn: {bearer}\r\n");
    let peer = std::thread::spawn(move || {
        for body in [r#"{"action":"schema"}"#, SAVE] {
            let (mut conn, _) = upstream.accept().unwrap();
            let req = read_request(&mut conn, 16384).unwrap();
            assert_eq!(req.target, SETUP);
            assert_eq!(req.origin.as_deref(), Some(ORIGIN));
            assert!(
                req.authorization.as_deref() == Some(&bearer),
                "setup bearer lost"
            );
            assert!(req.body == body.as_bytes());
            write!(conn, "HTTP/1.1 200 OK\r\nMcp-Session-Id: hidden\r\nWWW-Authenticate: hidden\r\nContent-Length: 2\r\n\r\n{{}}").unwrap();
        }
    });
    for body in [r#"{"action":"schema"}"#, SAVE] {
        let response = post(&server, SETUP, &header, body);
        assert!(response.starts_with("HTTP/1.1 200 "));
        assert!(response.contains("Cache-Control: no-store"));
        assert!(!response.contains("hidden"));
    }
    peer.join().unwrap();
}

#[test]
fn no_general_authorization_on_setup_or_neighboring_apis() {
    let (server, upstream) = proxy();
    let valid = format!("Authorization: Bearer {}\r\n", "x".repeat(43));
    let cases = [
        (SETUP, String::new()),
        (SETUP, "Authorization: Basic fixture\r\n".into()),
        (
            SETUP,
            format!("Authorization: Bearer {}!\r\n", "x".repeat(42)),
        ),
        (
            SETUP,
            format!("Authorization: Bearer {}\r\n", "x".repeat(42)),
        ),
        (
            SETUP,
            format!("Authorization: Bearer {}\r\n", "x".repeat(44)),
        ),
        ("/api/v1/infra/setup", valid.clone()),
        ("/api/v1/integrations", valid),
    ];
    let count = cases.len();
    let peer = std::thread::spawn(move || {
        for _ in 0..count {
            let (mut conn, _) = upstream.accept().unwrap();
            let req = read_request(&mut conn, 16384).unwrap();
            assert!(req.authorization.is_none());
            write!(
                conn,
                "HTTP/1.1 401 Unauthorized\r\nContent-Length: 2\r\n\r\n{{}}"
            )
            .unwrap();
        }
    });
    for (path, header) in cases {
        assert!(post(&server, path, &header, SAVE).starts_with("HTTP/1.1 401 "));
    }
    peer.join().unwrap();
}

#[test]
fn setup_stays_csrf_protected_and_rejects_duplicate_credentials() {
    let (server, upstream) = proxy();
    let auth = format!("Authorization: Bearer {}\r\n", "x".repeat(43));
    let cross_site = format!("Sec-Fetch-Site: cross-site\r\n{auth}");
    assert!(post(&server, SETUP, &cross_site, SAVE).starts_with("HTTP/1.1 403 "));
    let duplicate = format!("authorization: Basic other\r\n{auth}");
    assert!(post(&server, SETUP, &duplicate, SAVE).starts_with("HTTP/1.1 400 "));
    upstream.set_nonblocking(true).unwrap();
    assert_eq!(
        upstream.accept().unwrap_err().kind(),
        std::io::ErrorKind::WouldBlock
    );
}
