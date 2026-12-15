use mso_shell_core::assets::AssetRoot;
use mso_shell_core::managed::ManagedHostConfig;
use mso_shell_core::server::{start_loopback_server, RunningServer, ServerConfig};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpStream;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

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
        let mut client = TcpStream::connect(self.server.addr()).unwrap();
        write!(client, "{method} {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut wire = Vec::new();
        client.read_to_end(&mut wire).unwrap();
        let end = wire.windows(4).position(|w| w == b"\r\n\r\n").unwrap();
        let headers = std::str::from_utf8(&wire[..end]).unwrap();
        assert!(headers.starts_with("HTTP/1.1 200 OK"));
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
    assert!(headers.contains("Cache-Control: no-cache"));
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
    let (headers, body) = fixture.request("GET", "/files");
    assert!(headers.contains("Cache-Control: no-store"));
    assert!(body.len() > html.len());
    let (head, empty) = fixture.request("HEAD", "/files");
    assert!(head.contains("Content-Security-Policy:"));
    assert!(head.contains(&format!("Content-Length: {}", body.len())));
    assert!(empty.is_empty());
}
