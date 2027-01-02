//! GET /api/v1/features reads only manifests and checks entry containment.
//! Package content has an independent role and integrity check.
pub(crate) mod asset;
mod manifest;

use crate::{auth_me::answer, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, Uri},
    response::Response,
};
use mso_session::{Check, Role, SessionSource};
use mso_shell_core::{ownership::FEATURES, proxy::ProxyResponse};
use serde::Serialize;
use std::{
    env, fs,
    io::Read,
    path::{Path, PathBuf},
    sync::Arc,
    time::SystemTime,
};

#[derive(Serialize)]
struct Snapshot {
    #[serde(rename = "schemaVersion")]
    schema: u8,
    features: Vec<manifest::Summary>,
}

fn root() -> Option<PathBuf> {
    let home = crate::config::owner_home()?;
    let configured = env::var_os("MSO_FEATURES_DIR").unwrap_or_default();
    let dir = match manifest::trim(configured.to_str()?) {
        "" => PathBuf::from(home).join(".mso/features"),
        s => PathBuf::from(s),
    };
    dir.is_absolute().then_some(dir)
}

fn contained(package: &Path, entry: &str) -> Option<bool> {
    let base = package.join("dist").canonicalize().ok()?;
    let file = base.join(entry).canonicalize().ok()?;
    Some(
        file.strip_prefix(&base)
            .is_ok_and(|p| !p.as_os_str().to_string_lossy().starts_with("..")),
    )
}

#[cfg(target_os = "linux")]
fn read_manifest(package: &Path) -> Option<Vec<u8>> {
    use nix::fcntl::OFlag;
    use std::os::unix::fs::OpenOptionsExt;
    const MAX: u64 = 64 * 1024;
    let file = fs::OpenOptions::new()
        .read(true)
        .custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits())
        .open(package.join("manifest.json"))
        .ok()?;
    let metadata = file.metadata().ok()?;
    if !metadata.is_file() || metadata.len() > MAX {
        return None;
    }
    let mut bytes = Vec::new();
    file.take(MAX + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() as u64 == metadata.len()).then_some(bytes)
}

#[cfg(target_os = "linux")]
fn list(role: Role) -> Option<Vec<u8>> {
    let mut snapshot = Snapshot {
        schema: 1,
        features: Vec::new(),
    };
    if let Ok(entries) = fs::read_dir(root()?) {
        for entry in entries {
            let entry = entry.ok()?;
            let name = entry.file_name();
            let Some(id) = name.to_str().filter(|s| manifest::id(s)) else {
                continue;
            };
            if !entry.file_type().ok()?.is_dir() {
                continue;
            }
            let Some(bytes) = read_manifest(&entry.path()) else {
                continue;
            };
            let raw = String::from_utf8_lossy(&bytes);
            let value = match serde_json::from_str(&raw) {
                Ok(value) => value,
                Err(_) if serde_json::from_str::<&serde_json::value::RawValue>(&raw).is_ok() => {
                    return None
                }
                Err(_) => continue,
            };
            let Some(summary) = manifest::project(&value, id, role) else {
                continue;
            };
            if contained(&entry.path(), &summary.entry) != Some(true) {
                continue;
            }
            if summary.needs_bun {
                return None;
            }
            snapshot.features.push(summary);
        }
    }
    // Feature IDs contain only lowercase ASCII, digits and hyphens.
    snapshot.features.sort_by(|a, b| a.id.cmp(&b.id));
    serde_json::to_vec(&snapshot).ok()
}

#[cfg(not(target_os = "linux"))]
fn list(_: Role) -> Option<Vec<u8>> {
    None
}

pub(crate) async fn read(
    State((sessions, bun)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    let mut reply = if method == Method::GET || method == Method::HEAD {
        let target = uri
            .query()
            .map_or_else(|| FEATURES.to_owned(), |q| format!("{FEATURES}?{q}"));
        let mut response = answer(bun, Method::GET, target, headers, move |_, req| {
            let (status, body) = if env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
                (200, br#"{"schemaVersion":1,"features":[]}"#.to_vec())
            } else {
                let now = SystemTime::now()
                    .duration_since(SystemTime::UNIX_EPOCH)
                    .ok()?;
                match mso_session::check(&sessions, req.host, req.cookie, now.as_millis() as f64) {
                    Check::SignedIn(user) => (200, list(user.role)?),
                    Check::SignedOut => (401, br#"{"error":"unauthorized"}"#.to_vec()),
                    Check::AskBun(_) => return None,
                }
            };
            Some(ProxyResponse {
                status,
                content_type: "application/json".into(),
                body,
                extra_headers: vec![("X-MSO-Native-Handler".into(), "features".into())],
            })
        })
        .await;
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            HeaderValue::from_static("no-store, private"),
        );
        response
    } else {
        let mut response = super::read_only_rejection(method, headers);
        response
            .headers_mut()
            .insert("x-mso-native-handler", HeaderValue::from_static("features"));
        response
    };
    reply.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    reply
}
