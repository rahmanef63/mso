//! OPTIONS without the associated setup page, registration, or credential handlers.
use super::origin::{listener, trim};
use axum::{
    http::{header, HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
use reqwest::Url;
use std::env;

pub(super) fn register() -> Response {
    (
        StatusCode::NO_CONTENT,
        [
            ("access-control-allow-origin", "*"),
            ("access-control-allow-methods", "POST, OPTIONS"),
            ("access-control-allow-headers", "Content-Type"),
            ("access-control-max-age", "86400"),
        ],
    )
        .into_response()
}

// Mirrors sanitizedBrowserOrigin in lib/mcp/ui-config.ts. Unlike public
// discovery, setup excludes credentials and remote cleartext origins.
fn browser_origin(raw: &str) -> Option<String> {
    let url = Url::parse(trim(raw)).ok()?;
    let host = url.host_str()?;
    let local = matches!(host, "localhost" | "[::1]") || host.starts_with("127.");
    if !url.username().is_empty()
        || url.password().is_some()
        || !(url.scheme() == "https" || url.scheme() == "http" && local)
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

#[derive(Clone)]
pub(super) struct SetupOrigins {
    pub(super) public: String,
    ui: String,
}

impl SetupOrigins {
    pub(super) fn from_env() -> Self {
        Self::new(
            &env::var("OS_PUBLIC_ORIGIN").unwrap_or_default(),
            &env::var("OS_MCP_UI_ORIGIN").unwrap_or_default(),
        )
    }

    fn new(public: &str, configured_ui: &str) -> Self {
        let public = browser_origin(public).unwrap_or_else(|| "http://localhost:4005".into());
        let ui = if trim(configured_ui).is_empty() {
            public
                .split_once("://mso.")
                .map(|(scheme, tail)| format!("{scheme}://mso-ui.{tail}"))
        } else {
            browser_origin(configured_ui)
        }
        .unwrap_or_else(|| public.clone());
        Self { public, ui }
    }

    pub(super) fn response(&self, headers: &HeaderMap) -> Response {
        let base = [
            ("cache-control", "no-store, private"),
            ("referrer-policy", "no-referrer"),
            ("vary", "Origin"),
        ];
        // Match the literal Origin, not its normalized form. The Bun
        // request URL uses canonical localhost even with a custom Host.
        let Some(origin) = headers
            .get(header::ORIGIN)
            .and_then(|v| v.to_str().ok())
            .filter(|s| *s == self.public || *s == self.ui || *s == listener(headers))
            .filter(|_| headers.get_all(header::ORIGIN).iter().count() == 1)
        else {
            return (StatusCode::FORBIDDEN, base).into_response();
        };
        (
            StatusCode::NO_CONTENT,
            base,
            [
                ("access-control-allow-origin", origin),
                ("access-control-allow-methods", "POST, OPTIONS"),
                (
                    "access-control-allow-headers",
                    "Authorization, Content-Type",
                ),
            ],
        )
            .into_response()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn setup_matches_exact_origins_and_ignores_the_host_header() {
        let allow = SetupOrigins::new(" https://MSO.example.test:443/path ", "");
        let mut h = HeaderMap::new();
        h.insert(header::HOST, "other.test".parse().unwrap());
        for origin in ["https://mso.example.test", "https://mso-ui.example.test"] {
            h.insert(header::ORIGIN, origin.parse().unwrap());
            let r = allow.response(&h);
            assert_eq!(r.status(), StatusCode::NO_CONTENT);
            assert_eq!(r.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], origin);
        }
        h.append(header::ORIGIN, "https://mso.example.test".parse().unwrap());
        assert_eq!(allow.response(&h).status(), StatusCode::FORBIDDEN);
        for origin in ["https://other.test", "https://mso.example.test/", "null"] {
            h.insert(header::ORIGIN, origin.parse().unwrap());
            let r = allow.response(&h);
            assert_eq!(r.status(), StatusCode::FORBIDDEN);
            assert_eq!(r.headers()[header::VARY], "Origin");
            assert!(!r
                .headers()
                .contains_key(header::ACCESS_CONTROL_ALLOW_ORIGIN));
        }
    }

    #[test]
    fn invalid_explicit_ui_setting_falls_back_to_public_without_derivation() {
        let allow = SetupOrigins::new("https://mso.example.test", "http://external.test");
        assert_eq!(allow.ui, allow.public);
        for bad in [
            "https://name@host.test",
            "https://user:pw@host.test",
            "ftp://external.test",
            "bad",
        ] {
            assert_eq!(SetupOrigins::new(bad, "").public, "http://localhost:4005");
        }
        for valid in ["http://127.0.0.2:8080", "http://[::1]", "http://localhost"] {
            assert_eq!(SetupOrigins::new(valid, "").public, valid);
        }
    }

    #[test]
    fn registration_does_not_copy_setup_or_discovery_policy() {
        let response = register();
        assert_eq!(response.status(), StatusCode::NO_CONTENT);
        let h = response.headers();
        assert_eq!(h[header::ACCESS_CONTROL_ALLOW_METHODS], "POST, OPTIONS");
        assert_eq!(h[header::ACCESS_CONTROL_ALLOW_HEADERS], "Content-Type");
        assert_eq!(h[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert!(!h.contains_key(header::CACHE_CONTROL));
    }
}
