use axum::{body::Body, http::Request};
use http_body_util::BodyExt;
use serde_json::{json, Value};
use std::{cell::Cell, path::Path, sync::Arc};
use tower::ServiceExt;

tokio::task_local! {pub(super) static PROBE: Probe;}
pub(super) struct Probe {
    pub(super) key: String,
    pub(super) demo: bool,
    upstream: Value,
    used: Cell<bool>,
}

impl Probe {
    pub(super) fn fetch(&self, url: &str, auth: Option<&str>) -> Option<(u16, Vec<u8>)> {
        assert!(!self.used.replace(true));
        assert_eq!(self.upstream["url"], url);
        assert_eq!(self.upstream["auth"], json!(auth));
        let status = self.upstream["status"].as_u64()? as u16;
        if status == 0 {
            return None;
        }
        Some((status, self.upstream["body"].as_str()?.as_bytes().to_vec()))
    }
}

#[test]
fn page_numbers() {
    for (s, n) in [
        ("1e2", "100"),
        ("0X0B", "11"),
        ("0b11", "3"),
        ("1e21", "1e+21"),
        ("inf", "1"),
        (" 3.9 ", "3"),
        ("-1", "1"),
    ] {
        assert_eq!(super::page(s), n);
    }
}

#[tokio::test]
async fn router_parity() {
    // Built-in transport smoke test plus optional Bun differential corpus.
    let p = Probe {
        key: String::new(),
        demo: false,
        used: Cell::new(false),
        upstream: json!({
            "url":"https://api.openverse.org/v1/images/?q=%23%20x&page_size=20&page=1",
            "auth":null,"status":200,"body":r#"{"results":[{"url":"abc","license":"cc0"}]}"#
        }),
    };
    let reply = PROBE.scope(p, super::search("q=%23+x", "")).await;
    let bytes = reply.into_body().collect().await.unwrap().to_bytes();
    assert_eq!(
        serde_json::from_slice::<Value>(&bytes).unwrap()["results"][0]["license"],
        "CC0"
    );

    let Some(path) = std::env::var_os("MSO_STOCK_REPLAY") else {
        return;
    };
    let data: Value = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    let home = data["home"].as_str().unwrap();
    let sessions =
        mso_session::SessionSource::new(&Path::new(home).join(".mso"), None, |name| match name {
            "OS_SESSION_SECRET" => Some(data["secret"].as_str().unwrap().into()),
            "OS_PUBLIC_ORIGIN" => Some("https://mso.example.com".into()),
            "HOME" => Some(home.to_owned()),
            _ => None,
        });
    let app = crate::app(
        Arc::new(crate::config::RuntimeInfo::from_lookup(|_| None)),
        None,
        Arc::new(sessions),
    );
    let rows = data["rows"].as_array().unwrap();
    for row in rows {
        let probe = Probe {
            key: data["key"].as_str().unwrap().to_owned(),
            demo: data["demo"].as_bool().unwrap(),
            upstream: row["upstream"].clone(),
            used: Cell::new(false),
        };
        let target = row["target"].as_str().unwrap();
        let mut request = Request::builder()
            .method(row["method"].as_str().unwrap())
            .uri(target)
            .header("host", "mso.example.com");
        for (k, v) in row["headers"].as_object().unwrap() {
            request = request.header(k, v.as_str().unwrap());
        }
        PROBE
            .scope(probe, async {
                let response = app
                    .clone()
                    .oneshot(request.body(Body::empty()).unwrap())
                    .await
                    .unwrap();
                let expected = &row["result"];
                assert_eq!(expected["status"], response.status().as_u16(), "{target}");
                assert_eq!(response.headers()["x-mso-native-handler"], "stock");
                assert!(!response.headers().contains_key("set-cookie"));
                for (k, v) in expected["headers"].as_object().unwrap() {
                    assert_eq!(
                        *v,
                        json!(response.headers().get(k).map(|v| v.to_str().unwrap())),
                        "{target} {k}"
                    );
                }
                let bytes = response.into_body().collect().await.unwrap().to_bytes();
                assert_eq!(
                    expected["body"],
                    std::str::from_utf8(&bytes).unwrap(),
                    "{target}"
                );
                assert_eq!(PROBE.with(|p| p.used.get()), row["upstream"].is_object());
            })
            .await;
    }
    println!("matched {} stock responses", rows.len());
}
