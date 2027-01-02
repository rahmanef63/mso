use serde::Serialize;
use serde_json::Value;
use std::{fmt::Write, time::Duration};

#[derive(Serialize)]
pub(super) struct Item {
    id: String,
    thumb: String,
    url: String,
    title: String,
    creator: String,
    license: String,
}

fn text(v: &Value) -> String {
    v.as_str().unwrap_or_default().into()
}
fn first(a: &Value, b: &Value) -> String {
    a.as_str()
        .filter(|s| !s.is_empty())
        .map_or_else(|| text(b), String::from)
}

fn project(data: &Value, unsplash: bool) -> Option<Vec<Item>> {
    if data.is_null() {
        return None;
    }
    let rows = &data["results"];
    let mut out = Vec::new();
    if rows.is_null() {
        return Some(out);
    }
    for r in rows.as_array()? {
        if r.is_null() {
            return None;
        }
        let id = text(&r["id"]);
        let item = if unsplash {
            Item {
                id,
                thumb: text(&r["urls"]["small"]),
                url: text(&r["urls"]["regular"]),
                title: first(&r["alt_description"], &r["description"]),
                creator: text(&r["user"]["name"]),
                license: "Unsplash".into(),
            }
        } else {
            let slug = text(&r["license"]).to_uppercase();
            let license = match slug.as_str() {
                "" => "Openverse".into(),
                "CC0" | "PDM" => slug,
                _ => format!("CC {slug}"),
            };
            Item {
                id,
                thumb: first(&r["thumbnail"], &r["url"]),
                url: text(&r["url"]),
                title: text(&r["title"]),
                creator: text(&r["creator"]),
                license,
            }
        };
        if !item.url.is_empty() {
            out.push(item);
        }
    }
    Some(out)
}

fn encode(q: &str) -> String {
    let mut s = String::new();
    for b in q.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.!~*'()".contains(&b) {
            s.push(b as char);
        } else {
            write!(&mut s, "%{b:02X}").unwrap();
        }
    }
    s
}

pub(super) async fn search(q: &str, page: &str, key: &str) -> Option<Vec<Item>> {
    let q = encode(q);
    let (host, path, auth) = if key.is_empty() {
        (
            "api.openverse.org",
            format!("/v1/images/?q={q}&page_size=20&page={page}"),
            None,
        )
    } else {
        (
            "api.unsplash.com",
            format!("/search/photos?query={q}&per_page=24&page={page}"),
            Some(format!("Client-ID {key}")),
        )
    };
    let url = format!("https://{host}{path}");
    let (status, bytes) =
        tokio::time::timeout(Duration::from_secs(10), fetch(host, &url, auth.as_deref()))
            .await
            .ok()??;
    if !(200..300).contains(&status) {
        return None;
    }
    let raw = String::from_utf8_lossy(&bytes);
    project(
        &serde_json::from_str(raw.trim_start_matches('\u{feff}')).ok()?,
        auth.is_some(),
    )
}

async fn fetch(host: &str, url: &str, auth: Option<&str>) -> Option<(u16, Vec<u8>)> {
    #[cfg(test)]
    if let Ok(reply) = super::tests::PROBE.try_with(|p| p.fetch(url, auth)) {
        return reply;
    }
    let addresses: Vec<_> = tokio::net::lookup_host((host, 443)).await.ok()?.collect();
    if addresses.is_empty()
        || addresses
            .iter()
            .any(|a| mso_infra::net::is_forbidden_address(a.ip()))
    {
        return None;
    }
    let client = reqwest::Client::builder()
        .https_only(true)
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(host, &addresses)
        .build()
        .ok()?;
    let mut request = client.get(url).header("cache-control", "no-store");
    if let Some(value) = auth {
        request = request.header("authorization", value);
    }
    let mut response = request.send().await.ok()?;
    let status = response.status();
    const LIMIT: usize = 8 * 1024 * 1024;
    if !status.is_success() || response.content_length().is_some_and(|n| n > LIMIT as u64) {
        return None;
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        if chunk.len() > LIMIT - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&chunk);
    }
    Some((status.as_u16(), bytes))
}
