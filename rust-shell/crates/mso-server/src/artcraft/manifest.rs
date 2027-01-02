//! The static ArtCraft manifest, regenerated from `lib/artcraft/manifest*.ts`.

use crate::ordered_json::{self, Json};
use std::sync::OnceLock;

struct Manifest {
    version: String,
    apps: Vec<Json>,
}

static MANIFEST: OnceLock<Manifest> = OnceLock::new();

fn manifest() -> &'static Manifest {
    MANIFEST.get_or_init(|| {
        let text = include_str!("manifest.json");
        let parsed = ordered_json::parse(text.as_bytes()).expect("embedded manifest is valid JSON");
        let version = parsed
            .get("manifestVersion")
            .and_then(Json::as_str)
            .unwrap_or_default()
            .to_owned();
        let apps = parsed
            .get("apps")
            .and_then(Json::as_array)
            .map(<[Json]>::to_vec)
            .unwrap_or_default();
        Manifest { version, apps }
    })
}

pub fn version() -> &'static str {
    &manifest().version
}

pub fn apps() -> &'static [Json] {
    &manifest().apps
}

fn field<'a>(app: &'a Json, key: &str) -> &'a str {
    app.get(key).and_then(Json::as_str).unwrap_or_default()
}

fn formats(app: &Json) -> Vec<&str> {
    app.get("formats")
        .and_then(Json::as_array)
        .map(|items| items.iter().filter_map(Json::as_str).collect())
        .unwrap_or_default()
}

pub fn search(
    query: Option<&str>,
    priority: Option<&str>,
    format: Option<&str>,
    category: Option<&str>,
) -> Vec<&'static Json> {
    let query = query
        .map(|value| super::paths::trim_js(value).to_lowercase())
        .unwrap_or_default();
    let format = format
        .map(|value| {
            let lower = super::paths::trim_js(value).to_lowercase();
            lower.strip_prefix('.').unwrap_or(&lower).to_owned()
        })
        .unwrap_or_default();
    let category = category
        .map(|value| super::paths::trim_js(value).to_lowercase())
        .unwrap_or_default();
    apps()
        .iter()
        .filter(|app| {
            if priority.is_some_and(|wanted| field(app, "priority") != wanted) {
                return false;
            }
            if !category.is_empty() && field(app, "category").to_lowercase() != category {
                return false;
            }
            if !format.is_empty() && !formats(app).contains(&format.as_str()) {
                return false;
            }
            if query.is_empty() {
                return true;
            }
            let hay = format!(
                "{} {} {} {} {}",
                field(app, "id"),
                field(app, "name"),
                field(app, "category"),
                formats(app).join(" "),
                field(app, "repo")
            )
            .to_lowercase();
            hay.contains(&query)
        })
        .collect()
}

pub fn binary_names() -> Vec<&'static str> {
    apps()
        .iter()
        .map(|app| field(app, "binaryName"))
        .filter(|name| !name.is_empty())
        .collect()
}

pub fn current_platform() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("linux", "x86_64") => "linux-x86_64",
        ("linux", "aarch64") => "linux-arm64",
        ("macos", "aarch64") => "darwin-arm64",
        ("macos", "x86_64") => "darwin-x86_64",
        ("windows", "x86_64") => "win32-x64",
        _ => "unknown",
    }
}

pub fn platform_json(entry: &Json) -> Json {
    let platform = current_platform();
    let (status, tested) = if platform == "unknown" {
        ("unsupported", false)
    } else {
        let status = entry
            .get("platformSupport")
            .and_then(|support| support.get(platform))
            .and_then(Json::as_str)
            .unwrap_or("unsupported");
        (status, status == "supported")
    };
    Json::object(vec![
        ("platform", Json::string(platform)),
        ("status", Json::string(status)),
        ("tested", Json::Bool(tested)),
    ])
}

pub fn default_install(entry: &Json) -> Json {
    Json::object(vec![
        ("appId", Json::string(field(entry, "id"))),
        ("version", Json::string(field(entry, "version"))),
        ("stage", Json::string("registered")),
        ("archiveSha256", Json::string(field(entry, "archiveSha256"))),
        ("licenseFiles", Json::Array(Vec::new())),
        ("assetFiles", Json::Array(Vec::new())),
    ])
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn manifest_shape_matches_the_typescript_catalog() {
        assert_eq!(version(), "2026.12.17-ac20-r1");
        assert_eq!(apps().len(), 20);
        assert_eq!(
            apps()[0].get("id").and_then(Json::as_str),
            Some("photocraft")
        );
        assert_eq!(
            apps()[19].get("id").and_then(Json::as_str),
            Some("craft-anything")
        );
    }

    #[test]
    fn search_filters_like_bun() {
        let all = search(None, None, None, None);
        assert_eq!(all.len(), 20);
        assert_eq!(search(None, Some("P0"), None, None).len(), 3);
        assert_eq!(search(Some("  PHOTO "), None, None, None).len(), 2);
        assert_eq!(search(None, None, Some(".SVG"), None).len(), 3);
        assert_eq!(search(None, None, None, Some(" 3d-cad ")).len(), 1);
        assert_eq!(search(None, Some("P9"), None, None).len(), 0);
    }
}
