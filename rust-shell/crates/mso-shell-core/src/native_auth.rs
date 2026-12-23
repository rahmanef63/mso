use crate::origin::HostOrigin;
use crate::proxy::ProxyResponse;
use std::io::{Read, Write};
use std::net::{IpAddr, Ipv4Addr, Ipv6Addr, SocketAddr, TcpStream};
use std::time::{Duration, Instant};

const TIMEOUT: Duration = Duration::from_secs(2);
const MAX_REPLY_BYTES: usize = 8192;

/// The refusal for a native read, or `None` when Bun approved this session for `path`.
pub(crate) fn refuse(
    upstream: Option<&HostOrigin>,
    method: &str,
    path: &str,
    cookie: Option<&str>,
) -> Option<ProxyResponse> {
    let mut extra_headers = vec![("Cache-Control".into(), "no-store".into())];
    let status = if method != "GET" {
        extra_headers.push(("Allow".into(), "GET".into()));
        405
    } else {
        authorize(upstream, cookie, path).err()?
    };
    let code = match status {
        401 => "unauthorized",
        403 => "forbidden",
        405 => "method_not_allowed",
        _ => "native_auth_unavailable",
    };
    // Bun answers a missing session without a charset; the host's own refusals carry one.
    let content_type = if status == 401 { "application/json" } else { "application/json; charset=utf-8" };
    Some(ProxyResponse {
        status,
        content_type: content_type.into(),
        extra_headers,
        body: format!(r#"{{"error":"{code}"}}"#).into_bytes(),
    })
}

fn authorize(
    upstream: Option<&HostOrigin>,
    cookie: Option<&str>,
    path: &str,
) -> Result<(), u16> {
    let cookie = cookie.filter(|raw| {
        !raw.bytes().any(|b| b.is_ascii_control()) && raw.split(';').any(|pair| {
            pair.trim().split_once('=').is_some_and(|(name, value)| {
                matches!(name, "session" | "__Host-session") && !value.trim().is_empty()
            })
        })
    }).ok_or(401u16)?;
    let upstream = upstream.filter(|u| u.scheme == "http" && u.is_loopback()).ok_or(503u16)?;
    probe(upstream, cookie, path).unwrap_or(Err(503))
}

// Use the configured loopback authority. Only the cookie and exact route enter
// the probe, so client headers cannot supply an authorization decision.
fn probe(upstream: &HostOrigin, cookie: &str, path: &str) -> Option<Result<(), u16>> {
    let ip = if upstream.host == "[::1]" {
        IpAddr::V6(Ipv6Addr::LOCALHOST)
    } else {
        IpAddr::V4(Ipv4Addr::LOCALHOST)
    };
    let addr = SocketAddr::new(ip, upstream.port);
    let deadline = Instant::now() + TIMEOUT;
    let mut stream = TcpStream::connect_timeout(&addr, TIMEOUT).ok()?;
    stream.set_write_timeout(Some(deadline.checked_duration_since(Instant::now())?)).ok()?;
    let wire = format!(
        "GET /api/auth/me HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\nCookie: {cookie}\r\nX-MSO-Native-Route: {path}\r\n\r\n"
    );
    stream.write_all(wire.as_bytes()).ok()?;

    let mut buf = [0u8; MAX_REPLY_BYTES];
    let mut used = 0;
    while used < buf.len() {
        stream.set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?)).ok()?;
        let n = stream.read(&mut buf[used..]).ok()?;
        if n == 0 {
            return decision(std::str::from_utf8(&buf[..used]).ok()?, path);
        }
        used += n;
    }
    None
}

fn decision(response: &str, path: &str) -> Option<Result<(), u16>> {
    let (headers, body) = response.split_once("\r\n\r\n")?;
    let mut lines = headers.split("\r\n");
    match lines.next()?.strip_prefix("HTTP/1.1 ")?.split_once(' ')?.0 {
        "401" => return Some(Err(401)),
        "403" => return Some(Err(403)),
        "204" if body.is_empty() => {}
        _ => return None,
    }
    let mut approved = false;
    for line in lines {
        let (name, value) = line.split_once(':')?;
        if name.is_empty() || name.bytes().any(|b| !b.is_ascii_alphanumeric() && b != b'-')
            || value.bytes().any(|b| b.is_ascii_control() && b != b'\t')
            || name.eq_ignore_ascii_case("transfer-encoding")
            || name.eq_ignore_ascii_case("content-length") && value.trim() != "0"
        {
            return None;
        }
        if name.eq_ignore_ascii_case("x-mso-native-authorized") {
            if approved || value.trim() != path {
                return None;
            }
            approved = true;
        }
    }
    approved.then_some(Ok(()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_ambiguous_replies_and_old_backends() {
        let path = "/api/v1/sys/stats";
        let approval = format!("X-MSO-Native-Authorized: {path}\r\n");
        let reply = format!("HTTP/1.1 204 No Content\r\n{approval}\r\n");
        assert_eq!(decision(&reply, path), Some(Ok(())));
        assert_eq!(decision(&reply, "/api/v1/fs/read"), None);
        for invalid in [
            reply.replace("204", "200"),
            reply.replace("204", "302"),
            reply.replace(&approval, ""),
            reply.replace(&approval, &approval.repeat(2)),
            reply.replace(&approval, &format!("{approval}Content-Length: 1\r\n")),
            reply.trim_end().to_string(),
            format!("{reply}body"),
        ] {
            assert_eq!(decision(&invalid, path), None);
        }
    }
}
