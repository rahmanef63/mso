use super::{json_error, ProxyResponse};

// A static host can send its plain-text 404 or a successful SPA fallback for
// an unavailable read. Neither is an empty profile store or cockpit snapshot.
pub(super) fn normalize_read(path: &str, method: &str, response: ProxyResponse) -> ProxyResponse {
    if method != "GET" || !matches!(path, "/api/v1/agent-profiles" | "/api/v1/alfa/cockpit") {
        return response;
    }
    let mime = response.content_type.split(';').next().unwrap_or("").trim();
    if mime.eq_ignore_ascii_case("application/json") {
        return response;
    }
    let mut error = match response.status {
        404 => json_error(404, "not_found"),
        200..=299 => json_error(502, "upstream_invalid_content_type"),
        _ => return response,
    };
    error.extra_headers = response.extra_headers;
    error
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::proxy::match_route_policy;

    fn response(status: u16, mime: &str) -> ProxyResponse {
        ProxyResponse {
            status,
            content_type: mime.into(),
            body: b"upstream data".to_vec(),
            extra_headers: vec![("Content-Security-Policy".into(), "sandbox".into())],
        }
    }

    #[test]
    fn missing_alfa_reads_return_json_without_exposing_fallback_pages() {
        for url in ["/api/v1/agent-profiles", "/api/v1/alfa/cockpit?limit=10"] {
            let policy = match_route_policy(url).unwrap();
            assert!(policy.methods.contains(&"GET"));
            let missing = normalize_read(policy.path, "GET", response(404, "text/plain"));
            assert_eq!(missing.status, 404);
            assert_eq!(missing.body, br#"{"error":"not_found"}"#);
            assert!(missing.content_type.starts_with("application/json"));
            assert_eq!(missing.extra_headers.len(), 1);
            let html = normalize_read(policy.path, "GET", response(200, "text/html"));
            assert_eq!(html.status, 502);
            assert_eq!(html.body, br#"{"error":"upstream_invalid_content_type"}"#);
        }
    }

    #[test]
    fn leaves_json_auth_writes_and_other_routes_unchanged() {
        for (path, method, status, mime) in [
            ("/api/v1/alfa/cockpit", "GET", 200, "Application/JSON; charset=utf-8"),
            ("/api/v1/agent-profiles", "GET", 404, "application/json"),
            ("/api/v1/agent-profiles", "GET", 403, "text/plain"),
            ("/api/v1/agent-profiles", "GET", 401, "text/plain"),
            ("/api/v1/agent-profiles", "POST", 404, "text/plain"),
            ("/api/threads", "GET", 404, "text/plain"),
        ] {
            let out = normalize_read(path, method, response(status, mime));
            assert_eq!(out.status, status);
            assert_eq!(out.content_type, mime);
            assert_eq!(out.body, b"upstream data");
        }
    }
}
