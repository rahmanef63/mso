//! Bounded, single-response transport for known managed origins. The shared
//! cockpit API, SSE and WebSocket paths keep their own transport contracts.
use super::{
    body, parse_headers, ProxyResponse, UpstreamMode, MAX_UPSTREAM_BYTES, UPSTREAM_TIMEOUT,
};
use std::io::{self, Read};
use std::net::TcpStream;
use std::time::Instant;

const MAX_HEAD: usize = 65536;

struct Deadline<'a>(&'a mut TcpStream, Instant);
impl Read for Deadline<'_> {
    fn read(&mut self, dst: &mut [u8]) -> io::Result<usize> {
        let left = self.1.saturating_duration_since(Instant::now());
        if left.is_zero() {
            return Err(io::ErrorKind::TimedOut.into());
        }
        // The socket already has the shared 10s idle timeout. Only shorten
        // it as we approach the end-to-end cap, not once per data chunk.
        if left < UPSTREAM_TIMEOUT {
            self.0.set_read_timeout(Some(left))?;
        }
        self.0.read(dst)
    }
}

#[derive(Debug, PartialEq)]
enum Framing {
    Fixed(usize),
    Chunked,
    UntilClose,
}

fn framing(head: &str, no_body: bool) -> Option<Framing> {
    let mut framing = Framing::UntilClose;
    for line in head.split("\r\n").skip(1) {
        let (key, raw) = line.split_once(':')?;
        if !crate::http::is_token(key) || raw.chars().any(|c| c.is_control() && c != '\t') {
            return None;
        }
        let val = raw.trim();
        if key.eq_ignore_ascii_case("content-length") {
            if framing != Framing::UntilClose || !val.bytes().all(|v| v.is_ascii_digit()) {
                return None;
            }
            framing = Framing::Fixed(val.parse().ok()?);
        } else if key.eq_ignore_ascii_case("transfer-encoding") {
            if framing != Framing::UntilClose || !val.eq_ignore_ascii_case("chunked") {
                return None;
            }
            framing = Framing::Chunked;
        }
    }
    Some(if no_body { Framing::Fixed(0) } else { framing })
}

pub(super) fn read(
    socket: &mut TcpStream,
    method: &str,
    mode: UpstreamMode<'_>,
) -> Option<ProxyResponse> {
    let mut reader = Deadline(socket, Instant::now() + std::time::Duration::from_secs(60));
    receive(&mut reader, method, mode)
}

fn receive(reader: &mut impl Read, method: &str, mode: UpstreamMode<'_>) -> Option<ProxyResponse> {
    let mut buf = [0; 8192];
    let mut raw = Vec::new();
    let sep = loop {
        let n = reader.read(&mut buf).ok()?;
        if n == 0 {
            return None;
        }
        let search = raw.len().saturating_sub(3);
        raw.extend_from_slice(&buf[..n]);
        if let Some(i) = raw[search..].windows(4).position(|s| s == b"\r\n\r\n") {
            break search + i;
        }
        if raw.len() >= MAX_HEAD {
            return None;
        }
    };
    if sep + 4 > MAX_HEAD {
        return None;
    }
    let head = std::str::from_utf8(&raw[..sep]).ok()?;
    let (mut response, _) = parse_headers(head, mode, false, None)?;
    if !(200..600).contains(&response.status) {
        return None;
    }
    let budget = MAX_UPSTREAM_BYTES.checked_sub(sep + 4)?;
    let no_body = method == "HEAD" || matches!(response.status, 204 | 304);
    response.body = match framing(head, no_body)? {
        Framing::Fixed(len) => {
            let start = &raw[sep + 4..];
            if start.len() > len || len > budget {
                return None;
            }
            // Fill exactly one body allocation directly. Don't wait for the
            // upstream to close a complete fixed-length reply.
            let mut bytes = Vec::with_capacity(len);
            bytes.extend_from_slice(start);
            let remaining = len - start.len();
            if remaining != 0
                && reader.take(remaining as u64).read_to_end(&mut bytes).ok()? != remaining
            {
                return None;
            }
            bytes
        }
        encoding => {
            // Connection: close delimits replies of unknown length. Retain
            // the wire+header cap and compact chunk framing in the same Vec.
            loop {
                let n = reader.read(&mut buf).ok()?;
                if n == 0 {
                    break;
                }
                if n > MAX_UPSTREAM_BYTES - raw.len() {
                    return None;
                }
                raw.extend_from_slice(&buf[..n]);
            }
            body::into_body(raw, sep + 4, encoding == Framing::Chunked)?
        }
    };
    Some(response)
}

#[cfg(test)]
mod tests {
    use super::*;
    fn get(msg: &str, method: &str) -> Option<ProxyResponse> {
        receive(
            &mut msg.as_bytes(),
            method,
            UpstreamMode::ManagedApp("orca", None),
        )
    }
    #[test]
    fn accepts_complete_response_without_reading_again() {
        struct OneRead(bool);
        impl Read for OneRead {
            fn read(&mut self, d: &mut [u8]) -> io::Result<usize> {
                assert!(!self.0);
                self.0 = true;
                (&b"HTTP/1.1 200 OK\r\nContent-Length: 4\r\n\r\ndone"[..]).read(d)
            }
        }
        let r = receive(
            &mut OneRead(false),
            "GET",
            UpstreamMode::ManagedApp("orca", None),
        )
        .unwrap();
        assert_eq!(r.body, b"done");
    }
    #[test]
    fn requires_unambiguous_complete_responses() {
        for fields in [
            "Content-Length: 2",
            "Content-Length: 0",
            "Content-Length: 1\r\nContent-Length: 1",
            "Transfer-Encoding: chunked\r\nContent-Length: 1",
            "Transfer-Encoding: notchunked",
            "Invalid name: 1",
            "X-Value: a\nb",
            "Content-Length: 99999999",
        ] {
            assert!(get(&format!("HTTP/1.1 200 OK\r\n{fields}\r\n\r\nx"), "GET").is_none());
        }
        for (method, status) in [("HEAD", 200), ("GET", 304), ("POST", 204)] {
            let wire = format!("HTTP/1.1 {status} OK\r\nContent-Length: 5\r\n\r\n");
            assert!(get(&wire, method).unwrap().body.is_empty());
        }
    }
}
