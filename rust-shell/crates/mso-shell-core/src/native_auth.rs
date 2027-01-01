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
    ask(upstream, cookie, &format!("X-MSO-Native-Route: {path}\r\n"))
        .and_then(|reply| decision(&reply, path))
        .unwrap_or(Err(503))
}

/// Bun's word on one file read (`nativeFileGrant` in lib/host/native-file-grant.ts).
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum FileGrant {
    /// The settings for this read, form encoded.
    Allowed(String),
    Unauthorized,
    Limited,
    /// No clear answer: an older Bun, unusual settings, or none at all.
    Unknown,
}

pub(crate) fn file_grant(upstream: Option<&HostOrigin>, path: &str, cookie: Option<&str>) -> FileGrant {
    let Some(cookie) = cookie.filter(|raw| raw.contains("session")) else {
        return FileGrant::Unauthorized;
    };
    let upstream = upstream.filter(|u| u.scheme == "http" && u.is_loopback());
    let (Some(upstream), Some(view), false) = (upstream, file_view(), cookie.bytes().any(|b| b.is_ascii_control())) else {
        return FileGrant::Unknown;
    };
    ask(upstream, cookie, &format!("X-MSO-Native-Files: {path}\r\nX-MSO-Native-View: {view}\r\n"))
        .and_then(|reply| file_decision(&reply, path))
        .unwrap_or(FileGrant::Unknown)
}

/// The user and mount namespace this process reads files with; Bun compares them with its own.
fn file_view() -> Option<String> {
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::fs::MetadataExt as _;
        let user = std::fs::metadata("/proc/self").ok()?.uid();
        let mounts = std::fs::read_link("/proc/self/ns/mnt").ok()?;
        Some(format!("{user}:{}", mounts.to_str()?))
    }
    #[cfg(not(target_os = "linux"))]
    None
}

fn file_decision(response: &str, path: &str) -> Option<FileGrant> {
    let (head, body) = response.split_once("\r\n\r\n")?;
    let mut lines = head.split("\r\n");
    let status = lines.next()?.strip_prefix("HTTP/1.1 ")?.split_once(' ')?.0;
    let mut named = [None, None];
    for line in lines {
        let (name, value) = line.split_once(':')?;
        for (slot, wanted) in named.iter_mut().zip(["x-mso-native-files", "x-mso-native-files-policy"]) {
            if name.eq_ignore_ascii_case(wanted) && slot.replace(value.trim()).is_some() {
                return None;
            }
        }
    }
    if named[0] != Some(path) {
        return None;
    }
    match status {
        "401" => Some(FileGrant::Unauthorized),
        "429" => Some(FileGrant::Limited),
        "204" if body.is_empty() => named[1].map(|settings| FileGrant::Allowed(settings.to_owned())),
        _ => None,
    }
}

// Use the configured loopback authority. Only the cookie and the question of this host enter
// the request, so client headers cannot supply an authorization decision.
/// Only the changelog read can use this check. Bun compares namespace, uid
/// and checkout identity before returning its route-specific approval.
#[cfg(target_os = "linux")]
pub(crate) fn approve_changelog(upstream: &HostOrigin, cookie: &str, dev: u64, ino: u64) -> bool {
    if upstream.scheme != "http" || !upstream.is_loopback() || cookie.bytes().any(|b| b.is_ascii_control()) {
        return false;
    }
    let Some(view) = file_view() else { return false };
    let path = crate::changelog::PATH;
    let question = format!("X-MSO-Native-Route: {path}\r\nX-MSO-Native-View: {view}:{dev}:{ino}\r\n");
    ask(upstream, cookie, &question).and_then(|reply| decision(&reply, path)) == Some(Ok(()))
}

fn ask(upstream: &HostOrigin, cookie: &str, question: &str) -> Option<String> {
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
        "GET /api/auth/me HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\nCookie: {cookie}\r\n{question}\r\n"
    );
    stream.write_all(wire.as_bytes()).ok()?;

    let mut buf = [0u8; MAX_REPLY_BYTES];
    let mut used = 0;
    while used < buf.len() {
        stream.set_read_timeout(Some(deadline.checked_duration_since(Instant::now())?)).ok()?;
        let n = stream.read(&mut buf[used..]).ok()?;
        if n == 0 {
            return std::str::from_utf8(&buf[..used]).ok().map(str::to_owned);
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
    fn a_file_grant_needs_a_clear_answer() {
        let path = "/api/v1/fs/read";
        let named = format!("X-MSO-Native-Files: {path}\r\n");
        let reply = format!("HTTP/1.1 204 No Content\r\n{named}X-MSO-Native-Files-Policy: home=%2Fh\r\n\r\n");
        assert_eq!(file_decision(&reply, path), Some(FileGrant::Allowed("home=%2Fh".into())));
        assert_eq!(file_decision(&reply.replace("204", "401"), path), Some(FileGrant::Unauthorized));
        assert_eq!(file_decision(&reply.replace("204", "429"), path), Some(FileGrant::Limited));
        for unclear in [
            reply.replace("204", "200"),
            reply.replace("204", "403"),
            reply.replace(&named, ""),
            reply.replace(&named, &named.repeat(2)),
            reply.replace("-Policy", "-Other"),
            format!("{reply}body"),
            reply.replace("204", "401").replace(&named, ""),
        ] {
            assert_eq!(file_decision(&unclear, path), None, "{unclear}");
        }
        assert_eq!(file_decision(&reply, "/api/v1/fs/usage"), None);
    }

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
