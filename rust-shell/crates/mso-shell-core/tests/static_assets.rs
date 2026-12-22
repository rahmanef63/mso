use mso_shell_core::assets::AssetRoot;
use mso_shell_core::managed::ManagedHostConfig;
use mso_shell_core::server::{start_loopback_server, RunningServer, ServerConfig};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

#[path = "static_assets/ranges.rs"]
mod ranges;
#[path = "static_assets/variants.rs"]
mod variants;

struct Fixture {
    dir: PathBuf,
    server: RunningServer,
}

impl Fixture {
    fn new() -> Self {
        let stamp = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-static-{}-{stamp}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let server = start_loopback_server(ServerConfig {
            port: 0,
            assets: AssetRoot::open(&dir).unwrap(),
            api_origin: None,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();
        Self { dir, server }
    }

    fn request(&self, method: &str, path: &str) -> (String, Vec<u8>) {
        let (headers, body) = self.request_with(method, path, "");
        assert!(headers.starts_with("HTTP/1.1 200 OK"));
        (headers, body)
    }

    fn request_with(&self, method: &str, path: &str, extra: &str) -> (String, Vec<u8>) {
        let mut client = TcpStream::connect(self.server.addr()).unwrap();
        write!(client, "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n{extra}\r\n").unwrap();
        let mut wire = Vec::new();
        client.read_to_end(&mut wire).unwrap();
        let end = wire.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let headers = std::str::from_utf8(&wire[..end]).unwrap();
        assert!(headers.contains("X-Content-Type-Options: nosniff"));
        (headers.to_owned(), wire[end + 4..].to_vec())
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        self.server.stop();
        let _ = fs::remove_dir_all(&self.dir);
    }
}

#[test]
fn streams_binary_assets_and_returns_matching_head_without_a_body() {
    let fixture = Fixture::new();
    let bytes: Vec<u8> = (0..=255).cycle().take(256 * 1024 + 13).collect();
    fs::write(fixture.dir.join("file.webp"), &bytes).unwrap();
    let (headers, body) = fixture.request("GET", "/file.webp?v=1");
    assert_eq!(body, bytes);
    assert!(headers.contains("Content-Type: image/webp"));
    assert!(headers.contains("Cache-Control: public, max-age=300, must-revalidate"));
    assert!(headers.contains("Accept-Ranges: bytes"));
    assert!(headers.contains(&format!("Content-Length: {}", bytes.len())));
    let (head, empty) = fixture.request("HEAD", "/file.webp?v=1");
    assert_eq!(head, headers);
    assert!(empty.is_empty());
}

#[test]
fn immutable_assets_keep_cache_policy_and_refresh_length_after_replacement() {
    let fixture = Fixture::new();
    fs::create_dir_all(fixture.dir.join("_app/immutable")).unwrap();
    let path = fixture.dir.join("_app/immutable/app.js");
    for data in ["", "console.log(1);", "x"] {
        fs::write(&path, data).unwrap();
        let (headers, body) = fixture.request("GET", "/_app/immutable/app.js");
        assert!(headers.contains("Cache-Control: public, max-age=31536000, immutable"));
        assert!(headers.contains(&format!("Content-Length: {}", data.len())));
        assert_eq!(body, data.as_bytes());
    }
}

#[test]
fn html_navigation_head_counts_nonce_bytes_without_returning_html() {
    let fixture = Fixture::new();
    let html = "<script>ok()</script>";
    fs::write(fixture.dir.join("index.html"), html).unwrap();
    fs::write(fixture.dir.join("index.html.br"), "unused").unwrap();
    let (headers, body) = fixture.request_with(
        "GET", "/files", "Accept-Encoding: br\r\nIf-None-Match: *\r\nRange: bytes=0-1\r\n",
    );
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    assert!(headers.contains("Cache-Control: no-store"));
    assert!(!headers.contains("ETag:"));
    assert!(!headers.contains("Content-Encoding:"));
    assert!(!headers.contains("Accept-Ranges:"));
    assert!(body.len() > html.len());
    let (head, empty) = fixture.request("HEAD", "/files");
    assert!(head.contains("Content-Security-Policy:"));
    assert!(head.contains(&format!("Content-Length: {}", body.len())));
    assert!(empty.is_empty());
}

fn header<'a>(headers: &'a str, name: &str) -> &'a str {
    headers.lines().find_map(|line| line.split_once(": ")
        .filter(|(key, _)| *key == name).map(|(_, value)| value)).unwrap()
}

#[test]
fn revalidates_matching_tags_before_serving_ranges() {
    let fixture = Fixture::new();
    let path = fixture.dir.join("asset.txt");
    fs::write(&path, "asset").unwrap();
    let (headers, _) = fixture.request("GET", "/asset.txt");
    let tag = header(&headers, "ETag");
    let strong_form = tag.strip_prefix("W/").unwrap();
    for method in ["GET", "HEAD"] {
        let extra = format!("If-None-Match: \"stale\"\r\nIf-None-Match: {strong_form}\r\nRange: bytes=1-2\r\n");
        let (headers, body) = fixture.request_with(method, "/asset.txt", &extra);
        assert!(headers.starts_with("HTTP/1.1 304 Not Modified"));
        assert_eq!(header(&headers, "ETag"), tag);
        assert!(headers.contains("Cache-Control: public, max-age=300, must-revalidate"));
        assert!(!headers.contains("Content-Length:"));
        assert!(body.is_empty());
    }
    fs::write(&path, "replacement").unwrap();
    let (headers, body) = fixture.request_with("GET", "/asset.txt", &format!("If-None-Match: {tag}\r\n"));
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    assert_ne!(header(&headers, "ETag"), tag);
    assert_eq!(body, b"replacement");
}

#[test]
fn a_dotted_client_route_reloads_but_a_missing_asset_stays_404() {
    let f = Fixture::new();
    fs::write(f.dir.join("index.html"), "<p>shell</p>").unwrap();
    let route = "/editor/home/x/notes.txt";
    let html = "Accept: text/html,application/xhtml+xml\r\n";
    for (path, headers, served) in [
        (route, "Sec-Fetch-Dest: document\r\n", true),
        ("/files/a.b?view=1", "Sec-Fetch-Dest: document\r\n", true),
        (route, html, true),
        (route, "", false),
        (route, "Accept: */*\r\n", false),
        (route, "Sec-Fetch-Dest: script\r\nAccept: text/html\r\n", false),
        ("/_app/immutable/x.js", "Sec-Fetch-Dest: document\r\n", false),
        ("/_app/immutable/x.js", html, false),
    ] {
        for method in ["GET", "HEAD"] {
            let (head, body) = f.request_with(method, path, headers);
            if served {
                assert!(head.starts_with("HTTP/1.1 200"), "{method} {path} {headers}: {head}");
                assert!(head.contains("Content-Security-Policy:"));
                assert_eq!(body.is_empty(), method == "HEAD");
            } else {
                assert!(head.starts_with("HTTP/1.1 404"), "{method} {path} {headers}: {head}");
                assert!(head.contains("Content-Type: text/plain"));
            }
        }
    }
}
