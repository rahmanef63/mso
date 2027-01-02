//! Neither the read grant nor a configured Bun origin gives the Rust development
//! server authority to accept a Files write or replay it against another process.
use std::{fs, io::ErrorKind, net::TcpListener, sync::Arc};

use axum::{
    body::Body,
    http::{Request, StatusCode},
};
use http_body_util::BodyExt;
use mso_server::{app, config::RuntimeInfo};
use mso_session::SessionSource;
use mso_shell_core::{
    fs_files::{is_file_read, FileAnswer, FileReads, READ},
    origin::parse_loopback_origin,
    ownership::{method_owner, Owner},
    proxy::ForwardRequest,
};
use serde_json::{json, Value};
use tower::ServiceExt;

const MUTATIONS: [&str; 2] = ["/api/v1/fs/mkdir", "/api/v1/fs/write"];

#[test]
fn read_handler_excludes_post_even_with_an_empty_body() {
    let reads = FileReads::new(None);
    for target in MUTATIONS {
        assert_eq!(method_owner("POST", target), Owner::Bun);
        assert!(!is_file_read(target));
    }
    for target in MUTATIONS.into_iter().chain([READ]) {
        let request = ForwardRequest {
            method: "POST",
            target,
            host: Some("localhost"),
            cookie: None,
            authorization: None,
            content_type: Some("application/json"),
            accept: None,
            origin: None,
            sec_fetch_site: Some("same-origin"),
            body: &[],
        };
        assert!(matches!(
            reads.respond(&request, None),
            FileAnswer::Bun(None)
        ));
    }
}

#[tokio::test]
async fn unported_mutations_neither_act_nor_forward() {
    let home = std::env::temp_dir().join(format!("mso-files-hold-{}", std::process::id()));
    fs::create_dir(&home).unwrap();
    let trap = TcpListener::bind("127.0.0.1:0").unwrap();
    trap.set_nonblocking(true).unwrap();
    let url = format!("http://{}", trap.local_addr().unwrap());
    let input = json!({"path": home.join("absent"), "content":"never"});
    for bun in [None, Some(parse_loopback_origin(&url).unwrap())] {
        let router = app(
            Arc::new(RuntimeInfo::from_lookup(|_| None)),
            bun,
            Arc::new(SessionSource::new(&home, None, |_| None)),
        );
        for path in MUTATIONS {
            for suffix in ["", "/?test=1"] {
                let uri = format!("{path}{suffix}");
                let req = Request::post(&uri)
                    .header("content-type", "application/json")
                    .header("x-mso-native-files", READ)
                    .header("x-mso-native-files-policy", "untrusted")
                    .body(Body::from(input.to_string()))
                    .unwrap();
                let res = router.clone().oneshot(req).await.unwrap();
                assert_eq!(res.status(), StatusCode::NOT_FOUND);
                assert!(!res.headers().contains_key("x-mso-native-handler"));
                let bytes = res.into_body().collect().await.unwrap().to_bytes();
                assert_eq!(
                    serde_json::from_slice::<Value>(&bytes).unwrap(),
                    json!({"error":"not_ported", "owner":"bun", "path":uri.split('?').next().unwrap()})
                );
                assert_eq!(trap.accept().unwrap_err().kind(), ErrorKind::WouldBlock);
                assert!(fs::read_dir(&home).unwrap().next().is_none());
            }
        }
    }
    fs::remove_dir(home).unwrap();
}
