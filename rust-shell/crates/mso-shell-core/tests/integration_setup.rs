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
    let request = format!(
        "POST {path} HTTP/1.1\r\nHost: mso.example.test\r\nOrigin: {ORIGIN}\r\n{headers}\
        Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    conn.write_all(request.as_bytes()).unwrap();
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

const UI: &str = "https://mso-ui.example.test";

fn widget(server: &RunningServer, method: &str, headers: &str, body: &str) -> String {
    let mut conn = TcpStream::connect(server.addr()).unwrap();
    conn.set_read_timeout(Some(Duration::from_secs(4))).unwrap();
    // Queue the complete request before an invalid header can trigger early rejection.
    let request = format!(
        "{method} {SETUP} HTTP/1.1\r\nHost: mso.example.test\r\nOrigin: {UI}\r\nSec-Fetch-Site: same-site\r\n{headers}\
        Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}",
        body.len()
    );
    conn.write_all(request.as_bytes()).unwrap();
    let mut response = String::new();
    conn.read_to_string(&mut response).unwrap();
    response
}

#[test]
fn widget_preflight_and_submit_require_matching_bun_consent() {
    let (server, upstream) = proxy();
    let auth = format!("Authorization: Bearer {}\r\n", "x".repeat(43));
    let peer = std::thread::spawn(move || {
        for allowed in [UI, ORIGIN, UI, UI] {
            let (mut conn, _) = upstream.accept().unwrap();
            let req = read_request(&mut conn, 16384).unwrap();
            assert_eq!(req.origin.as_deref(), Some(UI));
            assert_eq!(req.target, SETUP);
            assert!(req.cookie.is_none());
            let status = if req.method == "OPTIONS" {
                assert!(req.authorization.is_none() && req.body.is_empty());
                "204 No Content"
            } else {
                assert_eq!(req.method, "POST");
                assert!(req.authorization.is_some() && req.body == SAVE.as_bytes());
                "200 OK"
            };
            write!(conn, "HTTP/1.1 {status}\r\nAccess-Control-Allow-Origin: {allowed}\r\n\
                Access-Control-Allow-Methods: POST, OPTIONS\r\nAccess-Control-Allow-Headers: Authorization, Content-Type\r\n\
                Access-Control-Allow-Credentials: true\r\nSet-Cookie: hidden\r\nContent-Length: 0\r\n\r\n").unwrap();
        }
    });
    let res = widget(&server, "OPTIONS", "", "");
    assert!(res.starts_with("HTTP/1.1 204 "));
    assert!(res.contains("Access-Control-Allow-Methods: POST, OPTIONS"));
    assert!(res.contains("Access-Control-Allow-Headers: Authorization, Content-Type"));
    assert!(!res.contains("Allow-Credentials") && !res.contains("hidden"));
    assert!(widget(&server, "POST", &auth, SAVE).starts_with("HTTP/1.1 403 "));
    let ok = widget(&server, "POST", &auth, SAVE);
    assert!(ok.starts_with("HTTP/1.1 200 "));
    assert!(ok.contains(&format!("Access-Control-Allow-Origin: {UI}")));
    assert!(!ok.contains("Allow-Credentials") && !ok.contains("hidden"));
    peer.join().unwrap();
}

#[test]
fn widget_rejects_ambient_authority_and_ambiguous_origins_before_forwarding() {
    let (server, upstream) = proxy();
    let auth = format!("Authorization: Bearer {}\r\n", "x".repeat(43));
    let cookies = format!("Cookie: session=fixture\r\n{auth}");
    let duplicate = format!("Origin: {ORIGIN}\r\n{auth}");
    assert!(widget(&server, "POST", "", SAVE).starts_with("HTTP/1.1 403 "));
    assert!(widget(&server, "POST", &cookies, SAVE).starts_with("HTTP/1.1 403 "));
    assert!(widget(&server, "POST", &duplicate, SAVE).starts_with("HTTP/1.1 400 "));
    upstream.set_nonblocking(true).unwrap();
    assert_eq!(upstream.accept().unwrap_err().kind(), std::io::ErrorKind::WouldBlock);
}
