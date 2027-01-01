//! Serve installed package bytes only after session, role, containment and digest checks.
#[cfg(target_os = "linux")]
use super::manifest;
#[cfg(target_os = "linux")]
use crate::reads::error;
use axum::response::Response;
#[cfg(target_os = "linux")]
use axum::{http::StatusCode, response::IntoResponse};
use mso_session::Role;
use mso_shell_core::ownership::feature_asset_parts;

#[cfg(target_os = "linux")]
mod files;

fn decode(s: &str) -> Option<String> {
    let mut iter = s.bytes();
    let mut bytes = Vec::with_capacity(s.len());
    while let Some(b) = iter.next() {
        bytes.push(if b == b'%' {
            let hi = char::from(iter.next()?).to_digit(16)?;
            let lo = char::from(iter.next()?).to_digit(16)?;
            (hi * 16 + lo) as u8
        } else {
            b
        });
    }
    String::from_utf8(bytes).ok()
}

pub(crate) fn parts(path: &str) -> Option<(String, String)> {
    let (id, file) = feature_asset_parts(path)?;
    Some((decode(id)?, decode(file)?))
}

#[cfg(not(target_os = "linux"))]
pub(crate) fn serve(_: (String, String), _: Role) -> Option<Response> {
    None
}

#[cfg(target_os = "linux")]
enum Failure {
    Bun,
    Package,
    Invalid,
    Missing,
    Outside,
    Large,
    Unreadable,
    Denied,
    Entry,
    Unverified,
    Unlisted,
    Mismatch,
}

#[cfg(target_os = "linux")]
pub(crate) fn serve((id, file): (String, String), role: Role) -> Option<Response> {
    use Failure::*;
    if !manifest::id(&id) {
        return Some(error(StatusCode::BAD_REQUEST, "invalid_feature_id"));
    }
    if !manifest::relative(&file) {
        return Some(error(StatusCode::BAD_REQUEST, "invalid_asset_path"));
    }
    let (status, code) = match load(&id, &file, role) {
        Ok(reply) => return Some(reply),
        Err(Bun) => return None,
        Err(Package) => (404, "feature_not_found"),
        Err(Invalid) => (400, "feature_asset_failed"),
        Err(Missing) => (404, "asset_not_found"),
        Err(Outside) => (403, "asset_path_outside_package"),
        Err(Large) => (413, "asset_unreadable"),
        Err(Unreadable) => (400, "asset_unreadable"),
        Err(Denied) => (403, "role_forbidden"),
        Err(Entry) => (500, "entry_integrity_mismatch"),
        Err(Unverified) => (500, "asset_integrity_unverified"),
        Err(Unlisted) => (403, "asset_not_in_manifest"),
        Err(Mismatch) => (500, "asset_integrity_mismatch"),
    };
    Some(error(StatusCode::from_u16(status).ok()?, code))
}

#[cfg(target_os = "linux")]
fn load(id: &str, file: &str, role: Role) -> Result<Response, Failure> {
    use ring::digest::{digest, SHA256};
    use Failure::*;
    let base = files::package(id)?;
    let bytes = files::read(&base, "manifest.json", 64 * 1024).map_err(|_| Package)?;
    let raw = String::from_utf8_lossy(&bytes);
    let value: serde_json::Value = serde_json::from_str(&raw).map_err(|_| Invalid)?;
    let declared = value["id"].as_str().ok_or(Invalid)?;
    let summary = manifest::project(&value, declared, Role::Owner).ok_or(Invalid)?;
    if declared != id {
        return Err(Package);
    }
    let dist = files::dist(&base, &summary.entry)?;
    if manifest::project(&value, id, role).is_none() {
        return Err(Denied);
    }
    let bytes = files::read(&dist, file, 5 * 1024 * 1024)?;
    let hash = digest(&SHA256, &bytes);
    let mut actual = String::from("sha256-");
    for b in hash.as_ref() {
        use std::fmt::Write;
        write!(actual, "{b:02x}").map_err(|_| Invalid)?;
    }
    if file == summary.entry {
        if value["integrity"] != actual {
            return Err(Entry);
        }
    } else {
        let files = value["files"].as_object().ok_or(Unverified)?;
        if files.get(file).ok_or(Unlisted)? != &actual {
            return Err(Mismatch);
        }
    }
    let version = value["version"].as_str().ok_or(Invalid)?;
    Ok(([
        ("content-type",mime(file)),
        ("x-frame-options","SAMEORIGIN"),
        ("referrer-policy","no-referrer"),
        ("content-security-policy",concat!("sandbox allow-scripts; default-src 'self'; script-src 'self' 'unsafe-inline'; ",
            "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; ",
            "connect-src 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'self'")),
        ("x-mso-feature-version",version),
    ],bytes).into_response())
}

#[cfg(target_os = "linux")]
fn mime(file: &str) -> &'static str {
    let ext = std::path::Path::new(file)
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("");
    match ext.to_ascii_lowercase().as_str() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "woff2" => "font/woff2",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mso_shell_core::ownership::{method_owner, Owner};

    #[test]
    fn path_decoding_does_not_apply_query_rules() {
        let path = "/api/v1/features/abc/asset/sub%2Ffile+name%20here";
        assert_eq!(
            parts(path),
            Some(("abc".into(), "sub/file+name here".into()))
        );
        assert_eq!(method_owner("GET", path), Owner::Rust);
        assert_eq!(method_owner("POST", path), Owner::Bun);
        assert!(parts(&format!("{path}%ff")).is_none());
        assert!(parts(&format!("{path}%")).is_none());
        for extra in ["", "file", "asset/"] {
            assert_eq!(
                method_owner("GET", &format!("/api/v1/features/abc/{extra}")),
                Owner::Bun
            );
        }
    }
}
