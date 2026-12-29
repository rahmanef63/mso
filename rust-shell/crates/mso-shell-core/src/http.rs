use std::fmt::Write as _;
use std::io::{self, Read, Write};
use std::net::TcpStream;
use std::time::{Duration, Instant};

pub const MAX_HEADER_BYTES: usize = 8192;
/// Longest silence between two reads, and the longest a whole request may take. Without a
/// total, one byte every few seconds holds a connection slot for hours.
const IDLE_TIMEOUT: Duration = Duration::from_secs(5);
const HEADER_TIMEOUT: Duration = Duration::from_secs(10);
const BODY_TIMEOUT: Duration = Duration::from_secs(30);
/// Slowest body upload that is still served, in bytes per second.
const MIN_BODY_RATE: u64 = 16 * 1024;

pub(crate) fn is_integration_setup(method: &str, target: &str) -> bool {
    method == "POST" && crate::setup_cors::is_setup(target)
}

#[derive(Debug, Clone, Default)]
pub struct McpRoutingHeaders {
    pub protocol_version: Option<String>,
    pub method: Option<String>,
    pub name: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ParsedRequest {
    pub method: String,
    pub target: String,
    pub host: Option<String>,
    pub x_forwarded_host: Option<String>,
    pub cookie: Option<String>,
    pub authorization: Option<String>,
    pub mcp: McpRoutingHeaders,
    pub(crate) app_headers: crate::proxy::managed_http::AppHeaders,
    pub accept: Option<String>,
    pub accept_encoding: Option<String>,
    pub if_none_match: Option<String>,
    pub range: Option<String>,
    pub has_if_range: bool,
    pub last_event_id: Option<String>,
    pub origin: Option<String>,
    pub sec_fetch_site: Option<String>,
    pub sec_fetch_dest: Option<String>,
    pub content_type: Option<String>,
    pub upgrade: Option<String>,
    pub connection: Option<String>,
    pub sec_websocket_key: Option<String>,
    pub sec_websocket_version: Option<String>,
    pub sec_websocket_protocol: Option<String>,
    pub sec_websocket_extensions: Option<String>,
    pub content_length: usize,
    pub has_transfer_encoding: bool,
    pub body: Vec<u8>,
    pub ws_head: Vec<u8>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ReadError {
    BadRequest,
    PayloadTooLarge,
}

pub fn read_request(stream: &mut TcpStream, max_body_bytes: usize) -> Result<ParsedRequest, ReadError> {
    read_request_with_limit(stream, |_, _, _| max_body_bytes)
}

fn append_header(header: &mut Option<String>, value: &str) {
    let combined = header.get_or_insert_with(String::new);
    if !combined.is_empty() {
        combined.push_str(", ");
    }
    combined.push_str(value);
}

fn set_single_header(slot: &mut Option<String>, value: &str) -> Result<(), ReadError> {
    if slot.is_some() || value.chars().any(char::is_control) {
        return Err(ReadError::BadRequest);
    }
    *slot = Some(value.to_owned());
    Ok(())
}

fn read_before(stream: &mut TcpStream, buf: &mut [u8], deadline: Instant) -> Result<usize, ReadError> {
    let left = deadline.saturating_duration_since(Instant::now()).min(IDLE_TIMEOUT);
    if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
        return Err(ReadError::BadRequest);
    }
    match stream.read(buf) {
        Ok(0) | Err(_) => Err(ReadError::BadRequest),
        Ok(n) => Ok(n),
    }
}

pub(crate) fn is_token(name: &str) -> bool {
    !name.is_empty()
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b"!#$%&'*+-.^_`|~".contains(&b))
}

pub fn read_request_with_limit<F>(stream: &mut TcpStream, max_body_for: F) -> Result<ParsedRequest, ReadError>
where
    F: FnOnce(&str, &str, Option<&str>) -> usize,
{
    read_request_within(stream, HEADER_TIMEOUT, max_body_for)
}

fn read_request_within<F>(
    stream: &mut TcpStream,
    header_timeout: Duration,
    max_body_for: F,
) -> Result<ParsedRequest, ReadError>
where
    F: FnOnce(&str, &str, Option<&str>) -> usize,
{
    let deadline = Instant::now() + header_timeout;
    let mut raw = Vec::new();
    let mut buf = [0u8; 2048];
    let header_end = loop {
        let n = read_before(stream, &mut buf, deadline)?;
        raw.extend_from_slice(&buf[..n]);
        if let Some(pos) = raw.windows(4).position(|w| w == b"\r\n\r\n") {
            break pos;
        }
        if raw.len() > MAX_HEADER_BYTES {
            return Err(ReadError::BadRequest);
        }
    };

    if header_end > MAX_HEADER_BYTES {
        return Err(ReadError::BadRequest);
    }
    let head = std::str::from_utf8(&raw[..header_end]).map_err(|_| ReadError::BadRequest)?;
    let mut lines = head.split("\r\n");
    let mut first = lines.next().ok_or(ReadError::BadRequest)?.split_whitespace();
    let method = first.next().ok_or(ReadError::BadRequest)?.to_string();
    let target = first.next().ok_or(ReadError::BadRequest)?.to_string();
    let version = first.next().ok_or(ReadError::BadRequest)?;
    if !version.starts_with("HTTP/1.") {
        return Err(ReadError::BadRequest);
    }

    let mut host = None;
    let mut x_forwarded_host = None;
    let mut cookie = None;
    let mut authorization = None;
    let is_mcp = target.split('?').next() == Some("/mcp");
    let mut mcp = McpRoutingHeaders::default();
    let mut app_headers = crate::proxy::managed_http::AppHeaders::default();
    let app_exchange = method == "POST" && target == "/__mso_app_auth";
    let mut accept = None;
    let mut accept_encoding = None;
    let mut if_none_match = None;
    let mut range = None;
    let mut has_if_range = false;
    let mut last_event_id = None;
    let mut origin = None;
    let mut sec_fetch_site = None;
    let mut sec_fetch_dest = None;
    let mut content_type = None;
    let mut upgrade = None;
    let mut connection = None;
    let mut sec_websocket_key = None;
    let mut sec_websocket_version = None;
    let mut sec_websocket_protocol = None;
    let mut sec_websocket_extensions = None;
    let mut content_length: Option<usize> = None;
    let mut has_transfer_encoding = false;

    for line in lines {
        // Anything another HTTP parser could read differently is refused, not repaired:
        // folded lines, spaces around the name, bare CR or LF inside a value.
        let (k, v) = line.split_once(':').ok_or(ReadError::BadRequest)?;
        if !is_token(k) || v.chars().any(|c| c.is_control() && c != '\t') {
            return Err(ReadError::BadRequest);
        }
        {
            let val = v.trim();
            match k.to_ascii_lowercase().as_str() {
                "host" if host.is_some() => return Err(ReadError::BadRequest),
                "host" => host = Some(val.to_string()),
                "x-forwarded-host" => x_forwarded_host = Some(val.to_string()),
                "cookie" => set_single_header(&mut cookie, val)?,
                "authorization" if authorization.is_some() && (app_exchange || is_integration_setup(&method, &target)) => {
                    return Err(ReadError::BadRequest);
                }
                "authorization" => authorization = Some(val.to_string()),
                "mcp-protocol-version" if is_mcp => set_single_header(&mut mcp.protocol_version, val)?,
                "mcp-method" if is_mcp => set_single_header(&mut mcp.method, val)?,
                "mcp-name" if is_mcp => set_single_header(&mut mcp.name, val)?,
                "accept" => accept = Some(val.to_string()),
                "accept-encoding" => append_header(&mut accept_encoding, val),
                "if-none-match" => append_header(&mut if_none_match, val),
                "range" => append_header(&mut range, val),
                "if-range" => has_if_range = true,
                "last-event-id" => last_event_id = Some(val.to_string()),
                "origin" => set_single_header(&mut origin, val)?,
                "sec-fetch-site" => set_single_header(&mut sec_fetch_site, val)?,
                "sec-fetch-dest" => set_single_header(&mut sec_fetch_dest, val)?,
                "x-forwarded-proto" => append_header(&mut app_headers.proto, val),
                "x-t3-orchestration-protocol" => set_single_header(&mut app_headers.t3, val)?,
                "x-hermes-session-token" => set_single_header(&mut app_headers.hermes, val)?,
                "content-type" => content_type = Some(val.to_string()),
                "upgrade" => upgrade = Some(val.to_string()),
                "connection" => connection = Some(val.to_string()),
                "sec-websocket-key" => sec_websocket_key = Some(val.to_string()),
                "sec-websocket-version" => sec_websocket_version = Some(val.to_string()),
                "sec-websocket-protocol" => sec_websocket_protocol = Some(val.to_string()),
                "sec-websocket-extensions" => sec_websocket_extensions = Some(val.to_string()),
                "content-length" => {
                    if content_length.is_some() || !val.bytes().all(|b| b.is_ascii_digit()) {
                        return Err(ReadError::BadRequest);
                    }
                    content_length = Some(val.parse().map_err(|_| ReadError::BadRequest)?);
                }
                "transfer-encoding" => has_transfer_encoding = true,
                // Deliberately ignore client-supplied `x-os-managed-app-host` and other headers.
                _ => {}
            }
        }
    }

    if has_transfer_encoding {
        return Err(ReadError::BadRequest);
    }
    let content_length = content_length.unwrap_or(0);
    let max_body_bytes = max_body_for(&method, &target, host.as_deref());
    if content_length > max_body_bytes {
        return Err(ReadError::PayloadTooLarge);
    }

    let trailing = &raw[header_end + 4..];
    let ws_head = if content_length == 0 && upgrade.is_some() {
        trailing.to_vec()
    } else {
        Vec::new()
    };
    let mut body = trailing.to_vec();
    if body.len() > content_length {
        body.truncate(content_length);
    }
    let deadline = Instant::now() + BODY_TIMEOUT + Duration::from_secs(content_length as u64 / MIN_BODY_RATE);
    while body.len() < content_length {
        let remaining = content_length - body.len();
        let to_read = remaining.min(buf.len());
        let n = read_before(stream, &mut buf[..to_read], deadline)?;
        body.extend_from_slice(&buf[..n]);
    }

    Ok(ParsedRequest {
        method,
        target,
        host,
        x_forwarded_host,
        cookie,
        authorization,
        mcp,
        app_headers,
        accept,
        accept_encoding,
        if_none_match,
        range,
        has_if_range,
        last_event_id,
        origin,
        sec_fetch_site,
        sec_fetch_dest,
        content_type,
        upgrade,
        connection,
        sec_websocket_key,
        sec_websocket_version,
        sec_websocket_protocol,
        sec_websocket_extensions,
        content_length,
        has_transfer_encoding,
        body,
        ws_head,
    })
}

// Match the Bun cockpit default in scripts/server-headers.mjs. The HTTPS edge
// owns transport security; managed origins deliberately use their own policy.
pub(crate) const COCKPIT_PERMISSIONS_POLICY: &str =
    "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)";

fn extra_header_is_safe(name: &str, value: &str) -> bool {
    !name.contains('\r') && !name.contains('\n') && !value.contains('\r') && !value.contains('\n')
}

// Opt in at native cockpit call sites only. Forwarded responses must preserve
// even the absence of a policy. Managed apps and streams have separate rules.
pub(crate) fn write_native_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    extra: &[(String, String)],
    body: &[u8],
) -> io::Result<()> {
    write_native_response_with_len(stream, status, content_type, extra, body.len(), body)
}

pub(crate) fn write_native_response_with_len(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    extra: &[(String, String)],
    content_len: usize,
    body: &[u8],
) -> io::Result<()> {
    // Use the same acceptance rule as the serializer. An invalid field that
    // will be dropped must not suppress the default. Keep accepted fields as-is.
    if extra.iter().any(|(k, v)| k.eq_ignore_ascii_case("permissions-policy") && extra_header_is_safe(k, v)) {
        return write_response_with_len(stream, status, content_type, extra, content_len, body);
    }
    let mut headers = Vec::with_capacity(extra.len() + 1);
    headers.extend_from_slice(extra);
    headers.push(("Permissions-Policy".into(), COCKPIT_PERMISSIONS_POLICY.into()));
    write_response_with_len(stream, status, content_type, &headers, content_len, body)
}

pub fn write_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    extra: &[(String, String)],
    body: &[u8],
) -> io::Result<()> {
    write_response_inner(stream, status, content_type, extra, body.len(), body, true)
}

pub fn write_response_with_len(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    extra: &[(String, String)],
    content_len: usize,
    body: &[u8],
) -> io::Result<()> {
    write_response_inner(stream, status, content_type, extra, content_len, body, true)
}

pub fn write_managed_response(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    extra: &[(String, String)],
    body: &[u8],
) -> io::Result<()> {
    write_response_inner(stream, status, content_type, extra, body.len(), body, false)
}

fn write_response_inner(
    stream: &mut TcpStream,
    status: u16,
    content_type: &str,
    extra: &[(String, String)],
    content_len: usize,
    body: &[u8],
    cockpit_headers: bool,
) -> io::Result<()> {
    let reason = match status {
        200 => "OK",
        201 => "Created",
        202 => "Accepted",
        204 => "No Content",
        206 => "Partial Content",
        301 => "Moved Permanently",
        302 => "Found",
        303 => "See Other",
        304 => "Not Modified",
        307 => "Temporary Redirect",
        308 => "Permanent Redirect",
        400 => "Bad Request",
        401 => "Unauthorized",
        403 => "Forbidden",
        404 => "Not Found",
        405 => "Method Not Allowed",
        409 => "Conflict",
        413 => "Payload Too Large",
        416 => "Range Not Satisfiable",
        422 => "Unprocessable Entity",
        426 => "Upgrade Required",
        429 => "Too Many Requests",
        500 => "Internal Server Error",
        501 => "Not Implemented",
        502 => "Bad Gateway",
        503 => "Service Unavailable",
        _ => "Error",
    };
    let mut head = format!("HTTP/1.1 {status} {reason}\r\nContent-Type: {content_type}\r\n");
    if status != 304 {
        let _ = write!(head, "Content-Length: {content_len}\r\n");
    }
    head.push_str(
        "X-Content-Type-Options: nosniff\r\n\
         Referrer-Policy: no-referrer\r\n\
         Connection: close\r\n",
    );
    if cockpit_headers {
        if !extra.iter().any(|(k, _)| k.eq_ignore_ascii_case("x-frame-options")) {
            head.push_str("X-Frame-Options: DENY\r\n");
        }
        head.push_str("Cross-Origin-Opener-Policy: same-origin\r\n");
    }
    for (k, v) in extra {
        if extra_header_is_safe(k, v) {
            head.push_str(k);
            head.push_str(": ");
            head.push_str(v);
            head.push_str("\r\n");
        }
    }
    head.push_str("\r\n");
    stream.write_all(head.as_bytes())?;
    if status != 304 && !body.is_empty() {
        stream.write_all(body)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn writer_keeps_policy_lines_but_drops_fields_containing_cr_or_lf() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        let extra = [
            ("Permissions-Policy".into(), "camera=(), microphone=()".into()),
            ("Permissions-Policy".into(), "invalid\rsuffix".into()),
            ("Permissions-Policy".into(), "invalid\nsuffix".into()),
            ("invalid\rname".into(), "camera=()".into()),
            ("invalid\nname".into(), "camera=()".into()),
            ("pErMiSsIoNs-PoLiCy".into(), "clipboard-write=(self)".into()),
        ];
        write_response(&mut server, 200, "text/plain", &extra, b"ok").unwrap();
        drop(server);
        let mut out = String::new();
        client.read_to_string(&mut out).unwrap();
        let (head, body) = out.split_once("\r\n\r\n").unwrap();
        assert_eq!(body, "ok");
        assert!(!head.contains("invalid"));
        let fields: Vec<_> = head
            .split("\r\n")
            .filter(|line| line.to_ascii_lowercase().starts_with("permissions-policy:"))
            .collect();
        assert_eq!(
            fields,
            [
                "Permissions-Policy: camera=(), microphone=()",
                "pErMiSsIoNs-PoLiCy: clipboard-write=(self)",
            ]
        );
    }

    fn rendered_response(
        write: impl FnOnce(&mut TcpStream) -> io::Result<()>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        write(&mut server).unwrap();
        drop(server);
        let mut response = String::new();
        client.read_to_string(&mut response).unwrap();
        response
    }

    fn policy_fields(response: &str) -> Vec<&str> {
        response
            .split_once("\r\n\r\n")
            .unwrap()
            .0
            .split("\r\n")
            .filter(|line| line.to_ascii_lowercase().starts_with("permissions-policy:"))
            .collect()
    }

    #[test]
    fn cockpit_writer_fills_only_a_missing_policy_and_preserves_body_and_length() {
        let expected = format!("Permissions-Policy: {COCKPIT_PERMISSIONS_POLICY}");
        let response = rendered_response(|stream| write_native_response(stream, 200, "text/plain", &[], b"ok"));
        assert_eq!(policy_fields(&response), [expected.as_str()]);
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        assert!(head.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(head.contains("Content-Length: 2\r\n"));
        assert!(head.contains("X-Frame-Options: DENY\r\n"));
        assert!(head.contains("X-Content-Type-Options: nosniff\r\n"));
        assert_eq!(body, "ok");

        let head_only =
            rendered_response(|stream| write_native_response_with_len(stream, 200, "text/plain", &[], 2, &[]));
        assert_eq!(policy_fields(&head_only), [expected.as_str()]);
        let (head, body) = head_only.split_once("\r\n\r\n").unwrap();
        assert!(head.contains("Content-Length: 2\r\n"));
        assert!(body.is_empty());

        let missing = rendered_response(|stream| write_native_response(stream, 404, "text/plain", &[], b"missing"));
        assert!(missing.starts_with("HTTP/1.1 404 Not Found\r\n"));
        assert_eq!(policy_fields(&missing), [expected.as_str()]);
        assert_eq!(missing.split_once("\r\n\r\n").unwrap().1, "missing");
    }

    #[test]
    fn rejected_policy_fields_do_not_suppress_cockpit_default() {
        let invalid = [
            ("Permissions-Policy".into(), "bad\rvalue".into()),
            ("pErMiSsIoNs-PoLiCy".into(), "bad\nvalue".into()),
            ("Permissions-Policy\r".into(), "camera=()".into()),
        ];
        let response = rendered_response(|stream| write_native_response(stream, 200, "text/plain", &invalid, b"ok"));
        let expected = format!("Permissions-Policy: {COCKPIT_PERMISSIONS_POLICY}");
        assert_eq!(policy_fields(&response), [expected.as_str()]);
        assert!(!response.contains("bad"));

        let listed = [
            ("Permissions-Policy".into(), "camera=()".into()),
            ("pErMiSsIoNs-PoLiCy".into(), "clipboard-write=()".into()),
        ];
        let response = rendered_response(|stream| write_native_response(stream, 200, "text/plain", &listed, b"ok"));
        assert_eq!(
            policy_fields(&response),
            ["Permissions-Policy: camera=()", "pErMiSsIoNs-PoLiCy: clipboard-write=()"]
        );

        // The Bun contract fills missing fields, not fields present with an
        // empty value. Keep an explicitly selected field byte-for-byte.
        let explicit = [("pErMiSsIoNs-PoLiCy".into(), String::new())];
        let response = rendered_response(|stream| write_native_response(stream, 200, "text/plain", &explicit, b"ok"));
        assert_eq!(policy_fields(&response), ["pErMiSsIoNs-PoLiCy: "]);
    }

    #[test]
    fn managed_writer_does_not_add_cockpit_default() {
        let response = rendered_response(|stream| write_managed_response(stream, 200, "text/plain", &[], b"ok"));
        assert!(policy_fields(&response).is_empty());
        let (head, body) = response.split_once("\r\n\r\n").unwrap();
        assert!(!head.contains("X-Frame-Options:"));
        assert_eq!(body, "ok");

        let explicit = [
            ("Permissions-Policy".into(), "camera=()".into()),
            ("permissions-policy".into(), "clipboard-write=()".into()),
        ];
        let response =
            rendered_response(|stream| write_managed_response(stream, 200, "text/plain", &explicit, b"ok"));
        assert_eq!(
            policy_fields(&response),
            ["Permissions-Policy: camera=()", "permissions-policy: clipboard-write=()"]
        );
    }

    #[test]
    fn a_dripping_client_is_cut_off() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let mut client = TcpStream::connect(listener.local_addr().unwrap()).unwrap();
        let (mut server, _) = listener.accept().unwrap();
        let drip = std::thread::spawn(move || {
            let _ = client.write_all(b"GET / HTTP/1.1\r\nX-Slow: ");
            while client.write_all(b"a").is_ok() {
                std::thread::sleep(Duration::from_millis(20));
            }
        });
        let start = Instant::now();
        let got = read_request_within(&mut server, Duration::from_millis(300), |_, _, _| 0);
        assert_eq!(got.err(), Some(ReadError::BadRequest));
        assert!(start.elapsed() < Duration::from_secs(3), "{:?}", start.elapsed());
        drop(server);
        drip.join().unwrap();
    }
}
