use super::{header, Fixture};
use std::fs;

#[test]
fn negotiates_precompressed_variants_and_validates_each_representation() {
    let fixture = Fixture::new();
    let source = b"const value = 42;";
    let br = [11, 8, 128, 99, 111, 110, 115, 116, 32, 118, 97, 108, 117, 101, 32, 61, 32, 52, 50, 59, 3];
    let gzip = [31, 139, 8, 0, 0, 0, 0, 0, 0, 3, 75, 206, 207, 43, 46, 81, 40, 75, 204, 41, 77, 85,
        176, 85, 48, 49, 178, 6, 0, 182, 78, 233, 43, 17, 0, 0, 0];
    fs::write(fixture.dir.join("app.js"), source).unwrap();
    fs::write(fixture.dir.join("app.js.br"), br).unwrap();
    fs::write(fixture.dir.join("app.js.gz"), gzip).unwrap();

    let (headers, body) = fixture.request_with("GET", "/app.js", "Accept-Encoding: gzip\r\nAccept-Encoding: BR\r\n");
    assert_eq!(body, br);
    assert_eq!(header(&headers, "Content-Encoding"), "br");
    assert_eq!(header(&headers, "Content-Type"), "application/javascript; charset=utf-8");
    assert_eq!(header(&headers, "Vary"), "Accept-Encoding");
    let br_tag = header(&headers, "ETag");

    let (preferred, body) = fixture.request_with("GET", "/app.js", "Accept-Encoding: br;q=0.1, gzip;q=0.9\r\n");
    assert_eq!(header(&preferred, "Content-Encoding"), "gzip");
    assert_eq!(body, gzip);

    let br_conditional = format!("Accept-Encoding: br\r\nIf-None-Match: {br_tag}\r\n");
    let (headers, body) = fixture.request_with("GET", "/app.js", &br_conditional);
    assert!(headers.starts_with("HTTP/1.1 304 Not Modified"));
    assert_eq!(header(&headers, "Vary"), "Accept-Encoding");
    assert!(body.is_empty());

    let gzip_conditional = format!("Accept-Encoding: br;q=0, gzip\r\nIf-None-Match: {br_tag}\r\n");
    let (headers, body) = fixture.request_with("GET", "/app.js", &gzip_conditional);
    assert!(headers.starts_with("HTTP/1.1 200 OK"));
    assert_eq!(body, gzip);
    assert_eq!(header(&headers, "Content-Encoding"), "gzip");
    assert_ne!(header(&headers, "ETag"), br_tag);
    let (head, body) = fixture.request_with("HEAD", "/app.js", &gzip_conditional);
    assert_eq!(head, headers);
    assert!(body.is_empty());

    let (headers, body) = fixture.request("GET", "/app.js");
    assert_eq!(body, source);
    assert_eq!(header(&headers, "Vary"), "Accept-Encoding");
    assert!(!headers.contains("Content-Encoding:"));
    assert_ne!(header(&headers, "ETag"), br_tag);
}

#[test]
fn skips_sidecar_older_than_source() {
    let fixture = Fixture::new();
    fs::write(fixture.dir.join("app.js"), "updated source").unwrap();
    let sidecar = fs::File::create(fixture.dir.join("app.js.br")).unwrap();
    sidecar.set_modified(std::time::UNIX_EPOCH).unwrap();
    let (headers, body) = fixture.request_with("GET", "/app.js", "Accept-Encoding: br\r\n");
    assert!(!headers.contains("Content-Encoding:"));
    assert_eq!(body, b"updated source");
}

#[cfg(unix)]
#[test]
fn skips_sidecar_symlink_outside_asset_root() {
    let fixture = Fixture::new();
    let outside = Fixture::new();
    fs::write(fixture.dir.join("app.js"), "public source").unwrap();
    let external = outside.dir.join("file.br");
    fs::write(&external, "private data").unwrap();
    std::os::unix::fs::symlink(external, fixture.dir.join("app.js.br")).unwrap();
    let (headers, body) = fixture.request_with("GET", "/app.js", "Accept-Encoding: br\r\n");
    assert!(!headers.contains("Content-Encoding:"));
    assert_eq!(body, b"public source");
}
