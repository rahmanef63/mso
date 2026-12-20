//! The private widget runs on a sibling origin. Bun owns the exact UI
//! origin allowlist and validates the grant again on the actual POST.
use crate::http::is_integration_setup;
use crate::origin::HostOrigin;
use crate::proxy::{forward_api_request, ForwardRequest};

const SETUP: &str = "/api/integrations/setup";

pub(crate) fn is_setup(target: &str) -> bool {
    target.split('?').next() == Some(SETUP)
}

pub(crate) fn setup_bearer(value: Option<&str>) -> Option<&str> {
    let value = value?;
    let token = value.strip_prefix("Bearer ")?;
    (token.len() == 43
        && token
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
    .then_some(value)
}

pub(crate) fn widget_allowed(upstream: Option<&HostOrigin>, req: &ForwardRequest<'_>) -> bool {
    let (Some(upstream), Some(origin)) = (upstream, req.origin) else {
        return false;
    };
    if !is_integration_setup(req.method, req.target)
        || req.sec_fetch_site != Some("same-site")
        || !origin.starts_with("https://")
        || req.cookie.is_some()
        || setup_bearer(req.authorization).is_none()
        || req.content_type.and_then(|v| v.split(';').next()) != Some("application/json")
    {
        return false;
    }

    // Check the configured origin before forwarding any private data.
    // No ambient authority, query string, grant or body goes into this probe.
    let check = forward_api_request(
        upstream,
        &ForwardRequest {
            method: "OPTIONS",
            target: SETUP,
            host: req.host,
            cookie: None,
            authorization: None,
            content_type: None,
            accept: None,
            origin: Some(origin),
            sec_fetch_site: req.sec_fetch_site,
            body: &[],
        },
    );
    check.status == 204
        && check
            .extra_headers
            .iter()
            .any(|(key, value)| key == "Access-Control-Allow-Origin" && value == origin)
}
