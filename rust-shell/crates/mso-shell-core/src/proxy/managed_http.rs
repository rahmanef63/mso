use super::{push_header_if_safe, ForwardRequest};
use crate::http::ParsedRequest;
use crate::managed::MANAGED_APP_HOST_HEADER;

#[derive(Clone, Debug, Default)]
pub(crate) struct AppHeaders {
    pub(crate) hermes: Option<String>,
    pub(crate) t3: Option<String>,
    pub(crate) proto: Option<String>,
}

pub(super) fn append(
    wire: &mut String,
    id: &str,
    req: &ForwardRequest<'_>,
    incoming: Option<&ParsedRequest>,
) {
    push_header_if_safe(wire, MANAGED_APP_HOST_HEADER, Some(id));
    // Cookies on another app or the cockpit never participate in this exchange.
    if let Some(raw) = req.cookie {
        let prefix = format!("__Host-mapp_{id}_");
        let selected = raw
            .split(';')
            .map(str::trim)
            .filter(|item| {
                item.split_once('=').is_some_and(|(name, _)| {
                    name == "__Host-mso-managed-app" || name.starts_with(&prefix)
                })
            })
            .collect::<Vec<_>>()
            .join("; ");
        push_header_if_safe(wire, "Cookie", Some(&selected));
    }
    // Only the managed application's own ticket exchange needs this header.
    // Bun still verifies the signature, purpose, expiry, host and live device.
    if req.method == "POST" && req.target == "/__mso_app_auth" {
        if let (Some(host), Some(origin), Some(auth)) = (req.host, req.origin, req.authorization) {
            let value = auth.strip_prefix("Bearer ");
            let public_host = host.strip_suffix(":443").unwrap_or(host);
            if origin
                .strip_prefix("https://")
                .is_some_and(|h| h.eq_ignore_ascii_case(public_host))
                && value.is_some_and(|v| {
                    (20..=4096).contains(&v.len())
                        && v.bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
                })
            {
                push_header_if_safe(wire, "Authorization", Some(auth));
            }
        }
    }
    let Some(src) = incoming else { return };
    push_header_if_safe(wire, "Sec-Fetch-Dest", src.sec_fetch_dest.as_deref());
    if !src.has_if_range {
        push_header_if_safe(wire, "Range", src.range.as_deref());
    }
    push_header_if_safe(wire, "If-None-Match", src.if_none_match.as_deref());
    if src.app_headers.proto.as_deref() == Some("https") {
        push_header_if_safe(wire, "X-Forwarded-Proto", Some("https"));
    }
    match id {
        "t3" => push_header_if_safe(
            wire,
            "X-T3-Orchestration-Protocol",
            src.app_headers.t3.as_deref(),
        ),
        "hermes" => push_header_if_safe(
            wire,
            "X-Hermes-Session-Token",
            src.app_headers.hermes.as_deref(),
        ),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_exchange_receives_ticket_and_cookies_belong_to_one_app() {
        let mut req = ForwardRequest {
            method: "POST",
            target: "/__mso_app_auth",
            host: Some("t3.apps.example.test"),
            cookie: Some("session=skip; __Host-mso-managed-app=local; __Host-mapp_t3_ok=1; __Host-mapp_orca_other=2"),
            authorization: Some("Bearer synthetic.ticket.value"),
            content_type: None,
            accept: None,
            origin: Some("https://t3.apps.example.test"),
            sec_fetch_site: Some("same-origin"),
            body: &[],
        };
        let run = |r: &ForwardRequest| {
            let mut out = String::new();
            append(&mut out, "t3", r, None);
            out
        };
        let wire = run(&req);
        assert!(wire.contains("Authorization: Bearer synthetic.ticket.value\r\n"));
        assert!(wire.contains("Cookie: __Host-mso-managed-app=local; __Host-mapp_t3_ok=1\r\n"));
        assert!(!wire.contains("session=skip") && !wire.contains("orca_other"));
        req.target = "/asset.js";
        assert!(!run(&req).contains("Authorization:"));
        req.target = "/__mso_app_auth";
        req.origin = Some("https://different.example.test");
        assert!(!run(&req).contains("Authorization:"));
        req.origin = Some("https://t3.apps.example.test");
        req.authorization = Some("Basic synthetic");
        assert!(!run(&req).contains("Authorization:"));
    }
}
