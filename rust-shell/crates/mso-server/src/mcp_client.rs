//! Public discovery document only. Never use a request header for the client or redirect URL.
use axum::{
    http::{header, HeaderMap, Method, StatusCode},
    response::{IntoResponse, Response},
    Json,
};
use mso_shell_core::ownership::MCP_CLIENT_METADATA;
use serde::Serialize;

// Field order matches mcpClientDocument in lib/infra/mcp-oauth-flow.ts.
#[derive(Serialize)]
struct Client {
    client_id: String,
    client_name: &'static str,
    client_uri: String,
    redirect_uris: [String; 1],
    grant_types: [&'static str; 2],
    response_types: [&'static str; 1],
    token_endpoint_auth_method: &'static str,
}

fn document(setting: Option<&str>) -> Response {
    let Some(origin) = mso_integrations::public_origin(setting) else {
        return (
            StatusCode::NOT_FOUND,
            [(header::CACHE_CONTROL, "no-store")],
            Json(serde_json::json!({"error": "public_https_origin_required"})),
        )
            .into_response();
    };
    let client = Client {
        client_id: format!("{origin}{MCP_CLIENT_METADATA}"),
        client_name: "MSO",
        redirect_uris: [format!("{origin}/api/integrations/mcp/callback")],
        client_uri: origin,
        grant_types: ["authorization_code", "refresh_token"],
        response_types: ["code"],
        token_endpoint_auth_method: "none",
    };
    (
        [(header::CACHE_CONTROL, "public, max-age=300")],
        Json(client),
    )
        .into_response()
}

pub(crate) async fn read(method: Method, headers: HeaderMap) -> Response {
    let response = if method == Method::GET || method == Method::HEAD {
        document(std::env::var("OS_PUBLIC_ORIGIN").ok().as_deref())
    } else {
        super::read_only_rejection(method, headers)
    };
    (
        [
            ("x-content-type-options", "nosniff"),
            ("x-mso-native-handler", "mcp_client_metadata"),
        ],
        response,
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn invalid_origins_are_not_cacheable() {
        for raw in [
            None,
            Some(""),
            Some("https://name@example.test"),
            Some("https://example.test/a"),
            Some("https://example.test/#fragment"),
            Some("https://example.test/?query"),
            Some("http://example.test"),
        ] {
            let res = document(raw);
            assert_eq!(res.status(), StatusCode::NOT_FOUND);
            assert_eq!(res.headers()[header::CACHE_CONTROL], "no-store");
        }
    }

    #[tokio::test]
    async fn only_configured_origin_appears_in_registration_fields() {
        let res = document(Some("https://MSO.example.test:443/"));
        assert_eq!(res.headers()[header::CACHE_CONTROL], "public, max-age=300");
        let bytes = axum::body::to_bytes(res.into_body(), 2048).await.unwrap();
        let parsed: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(
            parsed["client_id"],
            "https://mso.example.test/api/integrations/mcp/client-metadata"
        );
        assert_eq!(
            parsed["redirect_uris"][0],
            "https://mso.example.test/api/integrations/mcp/callback"
        );
        assert_eq!(parsed["token_endpoint_auth_method"], "none");
        assert_eq!(parsed.as_object().unwrap().len(), 7);
    }
}
