//! `lib/a2a/inbound-config.ts` and the loopback URL rules it relies on.

use crate::ordered_json::Json;
use reqwest::Url;

const MAX_A2A_URL_BYTES: usize = 4 * 1024;

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct InboundConfig {
    pub enabled: bool,
    pub origin: Option<String>,
    pub card_url: Option<String>,
    pub protocol_url: Option<String>,
    pub public_origin: Option<String>,
    pub loopback_origin: Option<String>,
    pub reason: Option<&'static str>,
}

impl InboundConfig {
    fn disabled(reason: &'static str) -> Self {
        Self {
            enabled: false,
            origin: None,
            card_url: None,
            protocol_url: None,
            public_origin: None,
            loopback_origin: None,
            reason: Some(reason),
        }
    }
}

fn trim_js(value: &str) -> &str {
    value.trim_matches(crate::reads::js_space)
}

pub fn clean_host(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let host = host.strip_prefix('[').unwrap_or(&host);
    let host = host.strip_suffix(']').unwrap_or(host);
    host.to_owned()
}

pub fn is_exact_loopback_host(host: &str) -> bool {
    let host = host.to_ascii_lowercase();
    let host = host.strip_prefix('[').unwrap_or(&host);
    let host = host.strip_suffix(']').unwrap_or(host);
    matches!(host, "127.0.0.1" | "::1" | "localhost")
}

pub fn is_loopback_url(url: &Url) -> bool {
    url.scheme() == "http" && is_exact_loopback_host(&clean_host(url))
}

fn a2a_loopback_enabled(get: &impl Fn(&str) -> Option<String>) -> bool {
    get("OS_A2A_ALLOW_LOOPBACK").as_deref() == Some("1")
}

fn port_or_80(url: &Url) -> String {
    url.port()
        .map_or_else(|| "80".to_owned(), |port| port.to_string())
}

fn origin_of(url: &Url) -> String {
    url.origin().ascii_serialization()
}

fn public_origin(get: &impl Fn(&str) -> Option<String>) -> (Option<String>, Option<&'static str>) {
    let Some(raw) = get("OS_PUBLIC_ORIGIN") else {
        return (None, None);
    };
    let raw = trim_js(&raw);
    if raw.is_empty() {
        return (None, None);
    }
    let Ok(url) = Url::parse(raw) else {
        return (None, Some("invalid_public_origin"));
    };
    if url.scheme() != "https" {
        return (None, Some("https_required"));
    }
    (Some(origin_of(&url)), None)
}

/// Reject the forms `basicUrl` rejects. A non-loopback candidate always ends in
/// the "must be exact HTTP loopback" refusal without a DNS lookup.
fn loopback_origin(get: &impl Fn(&str) -> Option<String>) -> Result<String, &'static str> {
    let raw = get("OS_A2A_LOOPBACK_ORIGIN")
        .map(|value| trim_js(&value).to_owned())
        .unwrap_or_default();
    let fallback_port = ["PORT", "MSO_PORT"]
        .into_iter()
        .find_map(|key| get(key).filter(|value| !value.is_empty()))
        .unwrap_or_else(|| "4005".to_owned());
    let text = if raw.is_empty() {
        format!("http://127.0.0.1:{fallback_port}")
    } else {
        raw
    };
    if text.len() > MAX_A2A_URL_BYTES {
        return Err("invalid_loopback_origin");
    }
    let url = Url::parse(&text).map_err(|_| "invalid_loopback_origin")?;
    if !url.username().is_empty()
        || !url.password().unwrap_or_default().is_empty()
        || url.fragment().is_some_and(|fragment| !fragment.is_empty())
    {
        return Err("invalid_loopback_origin");
    }
    if !is_loopback_url(&url) {
        return Err("invalid_loopback_origin");
    }
    if !a2a_loopback_enabled(get) {
        return Err("invalid_loopback_origin");
    }
    Ok(origin_of(&url))
}

pub fn inbound_config_from(get: &impl Fn(&str) -> Option<String>) -> InboundConfig {
    if get("NEXT_PUBLIC_OS_DEMO").as_deref() == Some("1") {
        return InboundConfig::disabled("demo_mode");
    }
    let public_enabled = get("OS_A2A_INBOUND_ENABLED").as_deref() != Some("0");
    let local_enabled = a2a_loopback_enabled(get);
    if !public_enabled && !local_enabled {
        return InboundConfig::disabled("disabled");
    }
    let (published_origin, published_reason) = if public_enabled {
        public_origin(get)
    } else {
        (None, None)
    };
    let loopback = if local_enabled {
        match loopback_origin(get) {
            Ok(origin) => Some(origin),
            Err(_) => {
                return InboundConfig {
                    enabled: false,
                    origin: None,
                    card_url: None,
                    protocol_url: None,
                    public_origin: published_origin,
                    loopback_origin: None,
                    reason: Some("invalid_loopback_origin"),
                }
            }
        }
    } else {
        None
    };
    let Some(origin) = published_origin.clone().or_else(|| loopback.clone()) else {
        return InboundConfig::disabled(published_reason.unwrap_or("public_origin_required"));
    };
    InboundConfig {
        enabled: true,
        card_url: Some(format!("{origin}/.well-known/agent-card.json")),
        protocol_url: Some(format!("{origin}/a2a/v1")),
        origin: Some(origin),
        public_origin: published_origin,
        loopback_origin: loopback,
        reason: None,
    }
}

pub fn inbound_config() -> InboundConfig {
    inbound_config_from(&|key| std::env::var(key).ok())
}

pub fn origin_for_request(config: &InboundConfig, request: &Url) -> Option<String> {
    if !config.enabled {
        return None;
    }
    if let Some(loopback) = &config.loopback_origin {
        if is_loopback_url(request) {
            let expected = Url::parse(loopback).ok()?;
            if port_or_80(request) == port_or_80(&expected) {
                return Some(origin_of(&expected));
            }
        }
    }
    config.public_origin.clone()
}

pub fn card_json(origin: &str, session: Option<(&str, &str, &[u16])>, local: bool) -> Json {
    let protocol = match session {
        Some((id, _, _)) => format!("{origin}/a2a/v1?session={id}"),
        None => format!("{origin}/a2a/v1"),
    };
    let scheme = if local { "msoLocal" } else { "msoBearer" };
    let bearer = if local { "MSO-LOCAL-A2A" } else { "MSO-A2A" };
    let (name, description, skill_id, skill_name, skill_description, tags) =
        match session {
            Some((_, _, units)) => {
                let mut prefixed: Vec<u16> = "MSO \u{00b7} ".encode_utf16().collect();
                prefixed.extend_from_slice(units);
                (
                    Json::from_utf16_units(prefixed),
                    Json::string("Same-host virtual MSO agent backed by one durable terminal AI session."),
                    "mso-local-session".to_owned(),
                    Json::from_utf16_units(units.to_vec()),
                    "Delegate work into this durable MSO terminal session context.",
                    vec!["mso", "session", "local-a2a"],
                )
            }
            None => (
                Json::string("MSO Agent"),
                Json::string("Authenticated Manef Shell OS agent. Each bearer credential is capability-scoped by the owner."),
                "mso-agent".to_owned(),
                Json::string("MSO Agent"),
                "Inspect or operate this MSO host within the exact read/write/exec capability granted to the inbound credential.",
                vec!["mso", "operations", "agent"],
            ),
        };
    let string_list =
        |items: &[&str]| Json::Array(items.iter().map(|item| Json::string(*item)).collect());
    Json::object(vec![
        ("name", name),
        ("description", description),
        ("version", Json::string("1.0.0")),
        (
            "supportedInterfaces",
            Json::Array(vec![Json::object(vec![
                ("url", Json::string(protocol)),
                ("protocolBinding", Json::string("JSONRPC")),
                ("protocolVersion", Json::string("1.0")),
            ])]),
        ),
        (
            "capabilities",
            Json::object(vec![
                ("streaming", Json::Bool(true)),
                ("pushNotifications", Json::Bool(false)),
                ("extendedAgentCard", Json::Bool(false)),
            ]),
        ),
        (
            "securitySchemes",
            Json::Object(vec![(
                scheme.to_owned(),
                Json::object(vec![(
                    "httpAuthSecurityScheme",
                    Json::object(vec![
                        ("scheme", Json::string("Bearer")),
                        ("bearerFormat", Json::string(bearer)),
                    ]),
                )]),
            )]),
        ),
        (
            "securityRequirements",
            Json::Array(vec![Json::object(vec![(
                "schemes",
                Json::Object(vec![(
                    scheme.to_owned(),
                    Json::object(vec![("list", Json::Array(Vec::new()))]),
                )]),
            )])]),
        ),
        ("defaultInputModes", string_list(&["text/plain"])),
        (
            "defaultOutputModes",
            string_list(&["text/plain", "application/json"]),
        ),
        (
            "skills",
            Json::Array(vec![Json::object(vec![
                ("id", Json::string(skill_id)),
                ("name", skill_name),
                ("description", Json::string(skill_description)),
                ("tags", string_list(&tags)),
                ("inputModes", string_list(&["text/plain"])),
                (
                    "outputModes",
                    string_list(&["text/plain", "application/json"]),
                ),
            ])]),
        ),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn env(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs
            .iter()
            .map(|(key, value)| ((*key).to_owned(), (*value).to_owned()))
            .collect();
        move |key| map.get(key).cloned()
    }

    #[test]
    fn enables_from_https_public_or_loopback() {
        let config = inbound_config_from(&env(&[
            ("OS_PUBLIC_ORIGIN", "https://mso.hub.acme.org/path"),
            ("OS_A2A_INBOUND_ENABLED", "1"),
        ]));
        assert!(config.enabled);
        assert_eq!(config.origin.as_deref(), Some("https://mso.hub.acme.org"));
        assert_eq!(
            config.public_origin.as_deref(),
            Some("https://mso.hub.acme.org")
        );
        assert_eq!(config.loopback_origin, None);

        let loopback = inbound_config_from(&env(&[
            ("OS_A2A_INBOUND_ENABLED", "0"),
            ("OS_A2A_ALLOW_LOOPBACK", "1"),
            ("OS_A2A_LOOPBACK_ORIGIN", " http://127.0.0.1:4005/ignored "),
        ]));
        assert!(loopback.enabled);
        assert_eq!(loopback.origin.as_deref(), Some("http://127.0.0.1:4005"));
        assert_eq!(loopback.public_origin, None);
        assert_eq!(
            loopback.loopback_origin.as_deref(),
            Some("http://127.0.0.1:4005")
        );
    }

    #[test]
    fn refuses_demo_http_origins_and_bad_loopback() {
        let demo = inbound_config_from(&env(&[
            ("NEXT_PUBLIC_OS_DEMO", "1"),
            ("OS_PUBLIC_ORIGIN", "https://mso.example.com"),
        ]));
        assert!(!demo.enabled);
        assert_eq!(demo.reason, Some("demo_mode"));

        let insecure = inbound_config_from(&env(&[
            ("OS_PUBLIC_ORIGIN", "http://mso.example.com"),
            ("OS_A2A_INBOUND_ENABLED", "1"),
        ]));
        assert!(!insecure.enabled);
        assert_eq!(insecure.reason, Some("https_required"));

        for bad in [
            "http://example.com:4005",
            "https://127.0.0.1:4005",
            "http://user:pass@127.0.0.1:4005",
            "http://127.0.0.1:4005/#frag",
            "http://127.0.0.1:4005/",
        ] {
            let config = inbound_config_from(&env(&[
                ("OS_A2A_INBOUND_ENABLED", "0"),
                ("OS_A2A_ALLOW_LOOPBACK", "1"),
                ("OS_A2A_LOOPBACK_ORIGIN", bad),
            ]));
            if bad == "http://127.0.0.1:4005/" {
                assert!(config.enabled, "{bad}");
            } else {
                assert!(!config.enabled, "{bad}");
                assert_eq!(config.reason, Some("invalid_loopback_origin"), "{bad}");
            }
        }
    }

    #[test]
    fn selects_loopback_origin_only_for_the_configured_port() {
        let config = inbound_config_from(&env(&[
            ("OS_PUBLIC_ORIGIN", "https://mso.example.com"),
            ("OS_A2A_ALLOW_LOOPBACK", "1"),
            ("OS_A2A_LOOPBACK_ORIGIN", "http://127.0.0.1:4005"),
        ]));
        let local = Url::parse("http://localhost:4005/.well-known/agent-card.json").unwrap();
        assert_eq!(
            origin_for_request(&config, &local).as_deref(),
            Some("http://127.0.0.1:4005")
        );
        let other = Url::parse("http://localhost:4006/.well-known/agent-card.json").unwrap();
        assert_eq!(
            origin_for_request(&config, &other).as_deref(),
            Some("https://mso.example.com")
        );
        let https = Url::parse("https://localhost:4005/.well-known/agent-card.json").unwrap();
        assert_eq!(
            origin_for_request(&config, &https).as_deref(),
            Some("https://mso.example.com")
        );
    }

    #[test]
    fn card_order_and_local_schema_match_bun() {
        let local = card_json("http://127.0.0.1:4005", None, true);
        assert_eq!(
            crate::ordered_json::to_string(&local),
            r#"{"name":"MSO Agent","description":"Authenticated Manef Shell OS agent. Each bearer credential is capability-scoped by the owner.","version":"1.0.0","supportedInterfaces":[{"url":"http://127.0.0.1:4005/a2a/v1","protocolBinding":"JSONRPC","protocolVersion":"1.0"}],"capabilities":{"streaming":true,"pushNotifications":false,"extendedAgentCard":false},"securitySchemes":{"msoLocal":{"httpAuthSecurityScheme":{"scheme":"Bearer","bearerFormat":"MSO-LOCAL-A2A"}}},"securityRequirements":[{"schemes":{"msoLocal":{"list":[]}}}],"defaultInputModes":["text/plain"],"defaultOutputModes":["text/plain","application/json"],"skills":[{"id":"mso-agent","name":"MSO Agent","description":"Inspect or operate this MSO host within the exact read/write/exec capability granted to the inbound credential.","tags":["mso","operations","agent"],"inputModes":["text/plain"],"outputModes":["text/plain","application/json"]}]}"#
        );
    }
}
