//! Serve the shared browser worker without a request to Bun. The build identifier
//! comes from the operator or the local runtime, never from an HTTP request.
use crate::proxy::ProxyResponse;

pub const PATH: &str = "/api/sw";
const PROGRAM: &str = include_str!("../../../../app/api/sw/worker.js");

pub fn response(build: &str) -> Option<ProxyResponse> {
    if build.is_empty()
        || build.len() > 128
        || !build
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._+-".contains(&b))
    {
        return None;
    }
    Some(ProxyResponse {
        status: 200,
        content_type: "application/javascript; charset=utf-8".into(),
        extra_headers: vec![
            (
                "Cache-Control".into(),
                "no-cache, no-store, must-revalidate".into(),
            ),
            ("Service-Worker-Allowed".into(), "/".into()),
            ("X-MSO-Native-Handler".into(), "service_worker".into()),
        ],
        body: PROGRAM.replace("__MSO_BUILD_ID__", build).into_bytes(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_is_bound_to_the_worker() {
        let result = response("v1.0+rc-2").unwrap();
        let body = String::from_utf8(result.body).unwrap();
        assert!(body.contains("const CACHE = \"mso-v1.0+rc-2\";"));
        assert!(!body.contains("__MSO_BUILD_ID__"));
        assert!(body.contains("if (!ASSETS.includes(url.pathname)) return;"));
    }

    #[test]
    fn invalid_build_is_never_inserted_in_script() {
        for invalid in ["", "line\nbreak", "quote\"", "with space", &"x".repeat(129)] {
            assert!(response(invalid).is_none());
        }
    }
}
