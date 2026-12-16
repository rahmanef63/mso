use super::{header, Fixture};
use std::fs;

#[test]
fn streams_closed_open_and_suffix_ranges() {
    let fixture = Fixture::new();
    let media: Vec<u8> = (0..=255).cycle().take(256 * 1024 + 13).collect();
    fs::write(fixture.dir.join("asset.webm"), &media).unwrap();
    let len = media.len();
    for (range, start, end) in [
        ("bytes=1000-66547", 1000, 66547),
        ("bytes=262144-", 262144, len - 1),
        ("bytes=-5", len - 5, len - 1),
        ("bytes=262144-999999999999999999999999", 262144, len - 1),
    ] {
        let extra = format!("Range: {range}\r\n");
        let (headers, body) = fixture.request_with("GET", "/asset.webm", &extra);
        assert!(headers.starts_with("HTTP/1.1 206 Partial Content"));
        assert_eq!(header(&headers, "Content-Range"), format!("bytes {start}-{end}/{len}"));
        assert_eq!(header(&headers, "Content-Length"), (end - start + 1).to_string());
        assert_eq!(body, media[start..=end]);
    }
}

#[test]
fn handles_unsatisfiable_ranges_and_falls_back_for_unsupported_requests() {
    let fixture = Fixture::new();
    fs::write(fixture.dir.join("asset.wav"), "0123456789").unwrap();
    fs::write(fixture.dir.join("empty.wav"), "").unwrap();
    for (path, range, len) in [
        ("/asset.wav", "bytes=10-20", 10),
        ("/asset.wav", "bytes=-0", 10),
        ("/asset.wav", "bytes=999999999999999999999999-", 10),
        ("/empty.wav", "bytes=0-", 0),
    ] {
        let (headers, body) = fixture.request_with("GET", path, &format!("Range: {range}\r\n"));
        assert!(headers.starts_with("HTTP/1.1 416 Range Not Satisfiable"));
        assert_eq!(header(&headers, "Content-Range"), format!("bytes */{len}"));
        assert!(body.is_empty());
    }

    let (full, bytes) = fixture.request("GET", "/asset.wav");
    let tag = header(&full, "ETag");
    let if_range = format!("Range: bytes=1-2\r\nIf-Range: {tag}\r\n");
    for extra in [
        "Range: bytes=1-2,3-4\r\n",
        "Range: bytes=1-2\r\nRange: bytes=3-4\r\n",
        "Range: bytes=2-1\r\n",
        "Range: bytes=+1-2\r\n",
        "Range: items=1-2\r\n",
        &if_range,
    ] {
        assert_eq!(fixture.request_with("GET", "/asset.wav", extra), (full.clone(), bytes.clone()));
    }
    assert_eq!(fixture.request_with("HEAD", "/asset.wav", "Range: bytes=1-2\r\n"), (full, vec![]));
}
