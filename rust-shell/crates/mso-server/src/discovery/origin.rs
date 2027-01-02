//! Mirror lib/mcp/origin.ts and the URL constructed by scripts/server-request.mjs.
//! This is separate from OAuth client registration, which requires a bare HTTPS origin.
use axum::http::{header, HeaderMap};
use reqwest::Url;
use std::env;

pub(super) fn trim(raw: &str) -> &str {
    raw.trim_matches(|c: char| c == '\u{feff}' || (c.is_whitespace() && c != '\u{85}'))
}

fn configured(get: impl Fn(&str) -> Option<String>) -> Option<String> {
    // An invalid first nonempty value falls through to the request, not the next setting.
    let raw = ["OS_PUBLIC_ORIGIN", "NEXT_PUBLIC_APP_URL", "APP_URL"]
        .into_iter()
        .filter_map(get)
        .find(|s| !trim(s).is_empty())?;
    let url = Url::parse(trim(&raw)).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| url.origin().ascii_serialization())
}

fn scheme(headers: &HeaderMap) -> &'static str {
    let tls = headers
        .get("x-forwarded-proto")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.split(',').next())
        .is_some_and(|s| s.trim().eq_ignore_ascii_case("https"));
    if tls {
        "https"
    } else {
        "http"
    }
}

fn request_origin(headers: &HeaderMap, port: u16) -> String {
    let scheme = scheme(headers);
    let url = headers
        .get(header::HOST)
        .and_then(|h| h.to_str().ok())
        .and_then(|host| Url::parse(&format!("{scheme}://{}", host.trim())).ok())
        .filter(|url| url.username().is_empty() && url.password().is_none());
    if let Some(url) = url {
        return url.origin().ascii_serialization();
    }
    local_origin(scheme, port)
}

fn local_origin(scheme: &str, port: u16) -> String {
    // The standalone listener binds to loopback. Bun uses localhost in its request URL.
    if matches!((scheme, port), ("https", 443) | ("http", 80)) {
        format!("{scheme}://localhost")
    } else {
        format!("{scheme}://localhost:{port}")
    }
}

fn port() -> u16 {
    env::var("MSO_SERVER_PORT")
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(4006)
}

pub(crate) fn listener(headers: &HeaderMap) -> String {
    local_origin(scheme(headers), port())
}

pub(super) fn public(headers: &HeaderMap) -> String {
    configured(|key| env::var(key).ok()).unwrap_or_else(|| request_origin(headers, port()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_first_nonempty_setting_is_considered() {
        let resolve = |first: &str| {
            configured(|k| {
                Some(if k == "OS_PUBLIC_ORIGIN" {
                    first.to_string()
                } else {
                    "https://fallback.example".into()
                })
            })
        };
        assert_eq!(
            resolve("\u{feff} ").as_deref(),
            Some("https://fallback.example")
        );
        assert_eq!(resolve("invalid"), None);
        assert_eq!(resolve("ftp://example.test"), None);
        assert_eq!(
            resolve("http://name:pass@EXAMPLE.test:80/x?q=1").as_deref(),
            Some("http://example.test")
        );
    }

    #[test]
    fn protocol_is_filtered_and_forwarded_authority_is_ignored() {
        let mut h = HeaderMap::new();
        h.insert("x-forwarded-host", "ignored.example".parse().unwrap());
        h.insert("x-forwarded-proto", "HTTPS, http".parse().unwrap());
        assert_eq!(request_origin(&h, 443), "https://localhost");
        h.insert(header::HOST, "u:p@other.example".parse().unwrap());
        assert_eq!(request_origin(&h, 4006), "https://localhost:4006");
        h.insert(header::HOST, "[::1]:80".parse().unwrap());
        h.insert("x-forwarded-proto", "other,https".parse().unwrap());
        assert_eq!(request_origin(&h, 4006), "http://[::1]");
    }
}
