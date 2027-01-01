use mso_shell_core::{
    assets::AssetRoot,
    http::read_request,
    managed::ManagedHostConfig,
    origin::{parse_loopback_origin, HostOrigin},
    proxy::ProxyResponse,
    server::{start_loopback_server_with, HostHandlers, RunningServer, ServerConfig},
};
use std::{
    io::{Read, Write},
    net::{SocketAddr, TcpListener, TcpStream},
    sync::{mpsc, Arc, Mutex},
    thread,
    time::{Duration, Instant},
};

const WAIT: Duration = Duration::from_secs(5);

fn host(handlers: HostHandlers, api_origin: Option<HostOrigin>) -> RunningServer {
    let root = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests");
    let config = ServerConfig {
        port: 0,
        assets: AssetRoot::open(root).unwrap(),
        api_origin,
        managed_hosts: ManagedHostConfig::default(),
        native_metrics: false,
        native_fs_root: None,
    };
    start_loopback_server_with(config, handlers).unwrap()
}

fn exchange(addr: SocketAddr, wire: &str, status: u16, expected: &str) {
    let mut conn = TcpStream::connect_timeout(&addr, WAIT).unwrap();
    conn.set_read_timeout(Some(WAIT)).unwrap();
    conn.write_all(wire.as_bytes()).unwrap();
    let mut response = String::new();
    conn.read_to_string(&mut response).unwrap();
    let (head, body) = response.split_once("\r\n\r\n").unwrap();
    assert!(head.starts_with(&format!("HTTP/1.1 {status} ")), "{head}");
    assert!(head
        .lines()
        .any(|s| s.eq_ignore_ascii_case("Cache-Control: no-store")));
    assert_eq!(body, expected);
}

fn me(addr: SocketAddr, id: &str, host: &str) {
    let cookie = if id.is_empty() {
        String::new()
    } else {
        format!("Cookie: session={id}\r\n")
    };
    let wire = format!("GET /api/auth/me HTTP/1.1\r\nHost: localhost\r\n{cookie}\r\n");
    let status = if id.is_empty() { 401 } else { 200 };
    exchange(addr, &wire, status, &format!("{host}:{id}"));
}

fn handler(host: &'static str, before: impl Fn(&str) + Send + Sync + 'static) -> HostHandlers {
    HostHandlers {
        changelog: false,
        worker: None,
        peers: None,
        files: None,
        auth_me: Some(Arc::new(move |req| {
            let id = match req.cookie {
                Some("session=A") => "A",
                Some("session=B") => "B",
                None => "",
                other => panic!("unexpected fixture cookie {other:?}"),
            };
            before(id);
            Some(ProxyResponse {
                status: if id.is_empty() { 401 } else { 200 },
                content_type: "text/plain".into(),
                extra_headers: vec![("Cache-Control".into(), "no-store".into())],
                body: format!("{host}:{id}").into_bytes(),
            })
        })),
    }
}

#[test]
fn connections_preserve_cookie_absence_and_server_identity() {
    let left = host(handler("left", |_| {}), None);
    let right = host(handler("right", |_| {}), None);
    for _ in 0..32 {
        for id in ["A", "B", "", "A"] {
            me(left.addr(), id, "left");
            me(right.addr(), id, "right");
        }
    }
    drop(left);
    me(right.addr(), "", "right");
}

#[test]
fn blocked_handler_does_not_serialize_other_sessions() {
    let (entered, ready) = mpsc::channel();
    let (release, paused) = mpsc::channel();
    let gate = Mutex::new(paused);
    let handlers = handler("host", move |id| {
        if id == "A" {
            entered.send(()).unwrap();
            gate.lock().unwrap().recv_timeout(WAIT).unwrap();
        }
    });
    let host = host(handlers, None);
    thread::scope(|scope| {
        let blocked = scope.spawn(|| me(host.addr(), "A", "host"));
        ready.recv_timeout(WAIT).unwrap();
        me(host.addr(), "B", "host");
        me(host.addr(), "", "host");
        release.send(()).unwrap();
        blocked.join().unwrap();
    });
}

fn accept(listener: &TcpListener) -> TcpStream {
    let deadline = Instant::now() + WAIT;
    loop {
        match listener.accept() {
            Ok((conn, _)) => {
                conn.set_nonblocking(false).unwrap();
                return conn;
            }
            Err(e) if e.kind() == std::io::ErrorKind::WouldBlock && Instant::now() < deadline => {
                thread::sleep(Duration::from_millis(1));
            }
            Err(e) => panic!("expected assistant request: {e}"),
        }
    }
}

#[test]
fn assistant_relays_revision_and_denials_without_authorization_header() {
    let listener = TcpListener::bind("127.0.0.1:0").unwrap();
    listener.set_nonblocking(true).unwrap();
    let url = format!("http://{}", listener.local_addr().unwrap());
    let host = host(
        HostHandlers::default(),
        Some(parse_loopback_origin(&url).unwrap()),
    );
    for (id, status, error) in [
        ("a", 403, "model_disabled"),
        ("b", 503, "model_preferences_unavailable"),
    ] {
        let revision = id.repeat(64);
        let payload =
            format!(r#"{{"messages":[],"model":"fixture/test","modelRevision":"{revision}"}}"#);
        let denied = format!(r#"{{"error":"{error}"}}"#);
        let wire = format!(
            "POST /api/assistant HTTP/1.1\r\nHost: localhost\r\nSec-Fetch-Site: same-origin\r\n\
             Cookie: session={id}\r\nAuthorization: Bearer synthetic\r\n\
             Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{payload}",
            payload.len()
        );
        thread::scope(|scope| {
            let client = scope.spawn(|| exchange(host.addr(), &wire, status, &denied));
            let mut stream = accept(&listener);
            let req = read_request(&mut stream, 1024).unwrap();
            assert_eq!(req.method, "POST");
            assert_eq!(req.target, "/api/assistant");
            assert_eq!(req.cookie, Some(format!("session={id}")));
            assert_eq!(req.authorization, None);
            assert_eq!(req.body, payload.as_bytes());
            write!(
                stream,
                "HTTP/1.1 {status} Denied\r\nContent-Type: application/json\r\n\
                 Content-Length: {}\r\nConnection: close\r\n\r\n{denied}",
                denied.len()
            )
            .unwrap();
            drop(stream);
            client.join().unwrap();
        });
    }
}
