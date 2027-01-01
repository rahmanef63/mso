use super::*;
use http_body_util::BodyExt;
use mso_shell_core::ownership::{method_owner, Owner, MCP_RESOURCE, PROTECTED_RESOURCE};

#[test]
fn development_ownership_is_limited_to_explicit_discovery_pairs() {
    for path in [AUTHORIZATION_SERVER, PROTECTED_RESOURCE, MCP_RESOURCE] {
        for method in ["GET", "OPTIONS"] {
            assert_eq!(method_owner(method, path), Owner::Rust);
            assert_eq!(method_owner(method, &format!("{path}/other")), Owner::Bun);
        }
        for method in ["HEAD", "POST", "DELETE"] {
            assert_eq!(method_owner(method, path), Owner::Bun);
        }
    }
    for path in ["/oauth/token", "/oauth/authorize", "/mcp"] {
        for method in ["GET", "POST", "OPTIONS"] {
            assert_eq!(method_owner(method, path), Owner::Bun);
        }
    }
}

#[tokio::test]
async fn public_documents_share_an_issuer_and_bearer_resource() {
    let issuer = "https://mso.example.test";
    for path in DISCOVERY_OPTIONS {
        let response = document(path, issuer);
        assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        assert_eq!(response.headers()[header::ACCESS_CONTROL_ALLOW_ORIGIN], "*");
        assert!(!response.headers().contains_key(header::SET_COOKIE));
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let doc: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(doc["scopes_supported"], serde_json::json!(SCOPES));
        if *path == AUTHORIZATION_SERVER {
            assert_eq!(doc["issuer"], issuer);
            assert_eq!(
                doc["code_challenge_methods_supported"],
                serde_json::json!(["S256"])
            );
            assert_eq!(
                doc["token_endpoint_auth_methods_supported"],
                serde_json::json!(["none"])
            );
        } else {
            assert_eq!(doc["resource"], format!("{issuer}/mcp"));
            assert_eq!(doc["authorization_servers"], serde_json::json!([issuer]));
            assert_eq!(
                doc["bearer_methods_supported"],
                serde_json::json!(["header"])
            );
        }
    }
}

#[test]
fn registration_and_setup_only_own_options() {
    for path in [REGISTER, SETUP] {
        assert_eq!(method_owner("OPTIONS", path), Owner::Rust);
        assert_eq!(
            method_owner("OPTIONS", &format!("{path}/extra")),
            Owner::Bun
        );
        for method in ["GET", "HEAD", "POST", "DELETE", "PATCH", "PUT"] {
            assert_eq!(method_owner(method, path), Owner::Bun);
        }
    }
}

#[tokio::test]
async fn unrelated_methods_use_the_existing_unported_handler() {
    use axum::http::Request;
    use tower::ServiceExt;
    let app = routes::<()>();
    for path in [REGISTER, SETUP] {
        for method in [Method::GET, Method::POST, Method::DELETE] {
            let req = Request::builder()
                .uri(path)
                .method(method)
                .body(Body::empty())
                .unwrap();
            let response = app.clone().oneshot(req).await.unwrap();
            assert_eq!(response.status(), StatusCode::NOT_FOUND);
            assert!(!response.headers().contains_key(header::ALLOW));
            assert!(!response.headers().contains_key("x-mso-native-handler"));
            assert_eq!(response.headers()[header::CACHE_CONTROL], "no-store");
        }
    }
}
