//! Install-state, job-store and preview-cache file reads with bounded buffers.

use crate::ordered_json::{self, Json, ParseError};
use std::{
    fs::{self, File},
    io::Read,
    path::{Path, PathBuf},
};

use super::{
    manifest,
    paths::{self, Dirs, PathError, Scope},
};

pub const MAX_STATE_BYTES: u64 = 64 * 1024 * 1024;
const MAX_PREVIEW_JSON_BYTES: u64 = MAX_STATE_BYTES;

pub enum Parsed<T> {
    Value(T),
    Unsupported,
}

fn truthy(value: &Json) -> bool {
    match value {
        Json::Null => false,
        Json::Bool(value) => *value,
        Json::Number(number) => *number != 0.0 && !number.is_nan(),
        Json::String(text) => !text.is_empty(),
        Json::String16(units) => !units.is_empty(),
        Json::Array(_) | Json::Object(_) => true,
    }
}

fn open_state(path: &Path) -> Option<File> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(OFlag::O_NONBLOCK.bits());
    }
    options.open(path).ok()
}

fn read_state_bytes(path: &Path) -> Parsed<Option<Vec<u8>>> {
    let Some(file) = open_state(path) else {
        return Parsed::Value(None);
    };
    let Ok(metadata) = file.metadata() else {
        return Parsed::Value(None);
    };
    if !metadata.is_file() {
        return Parsed::Value(None);
    }
    if metadata.len() > MAX_STATE_BYTES {
        return Parsed::Unsupported;
    }
    let mut bytes = Vec::new();
    if file
        .take(MAX_STATE_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return Parsed::Value(None);
    }
    if bytes.len() as u64 > MAX_STATE_BYTES {
        return Parsed::Unsupported;
    }
    Parsed::Value(Some(bytes))
}

fn parse_state(bytes: &[u8]) -> Result<Json, ParseError> {
    ordered_json::parse(bytes)
}

pub struct InstallState {
    pub manifest_version: String,
    pub platform: String,
    pub updated_at: String,
    apps: Json,
}

impl InstallState {
    fn fallback() -> Self {
        Self {
            manifest_version: manifest::version().to_owned(),
            platform: manifest::current_platform().to_owned(),
            updated_at: super::memory::iso_now(),
            apps: Json::Object(Vec::new()),
        }
    }

    #[cfg(test)]
    pub fn app(&self, id: &str) -> Option<&Json> {
        let Json::Object(pairs) = &self.apps else {
            return None;
        };
        pairs
            .iter()
            .find(|(key, _)| key == id)
            .map(|(_, value)| value)
    }

    pub fn take_app(&mut self, id: &str) -> Option<Json> {
        let Json::Object(pairs) = &mut self.apps else {
            return None;
        };
        let index = pairs.iter().position(|(key, _)| key == id)?;
        let value = std::mem::replace(&mut pairs[index].1, Json::Null);
        (!matches!(value, Json::Null)).then_some(value)
    }
}

pub fn read_install_state(dirs: &Dirs) -> Parsed<InstallState> {
    let bytes = match read_state_bytes(&dirs.install_state_file) {
        Parsed::Value(Some(bytes)) => bytes,
        Parsed::Value(None) => return Parsed::Value(InstallState::fallback()),
        Parsed::Unsupported => return Parsed::Unsupported,
    };
    let parsed = match parse_state(&bytes) {
        Ok(value) => value,
        Err(ParseError::Invalid) => return Parsed::Value(InstallState::fallback()),
        Err(ParseError::Unsupported) => return Parsed::Unsupported,
    };
    let fallback = InstallState::fallback();
    let Json::Object(mut pairs) = parsed else {
        return Parsed::Value(fallback);
    };
    let apps_index = pairs.iter().position(|(key, _)| key == "apps");
    let Some(apps_index) = apps_index else {
        return Parsed::Value(fallback);
    };
    let apps = match std::mem::replace(&mut pairs[apps_index].1, Json::Null) {
        value @ (Json::Object(_) | Json::Array(_)) => value,
        _ => return Parsed::Value(fallback),
    };
    let string_field = |key: &str, default: &str| {
        pairs
            .iter()
            .find(|(name, _)| name == key)
            .and_then(|(_, value)| Json::as_str(value))
            .unwrap_or(default)
            .to_owned()
    };
    Parsed::Value(InstallState {
        manifest_version: string_field("manifestVersion", &fallback.manifest_version),
        platform: string_field("platform", &fallback.platform),
        updated_at: string_field("updatedAt", &fallback.updated_at),
        apps,
    })
}

#[derive(Clone, Debug)]
pub enum Jobs {
    Object(Vec<(String, Json)>),
    Array(Vec<Json>),
}

pub fn read_jobs(dirs: &Dirs) -> Parsed<Option<Jobs>> {
    let bytes = match read_state_bytes(&dirs.jobs_state_file) {
        Parsed::Value(Some(bytes)) => bytes,
        Parsed::Value(None) => return Parsed::Value(None),
        Parsed::Unsupported => return Parsed::Unsupported,
    };
    let parsed = match parse_state(&bytes) {
        Ok(value) => value,
        Err(ParseError::Invalid) => return Parsed::Value(None),
        Err(ParseError::Unsupported) => return Parsed::Unsupported,
    };
    let Json::Object(mut pairs) = parsed else {
        return Parsed::Value(None);
    };
    let Some(index) = pairs.iter().position(|(key, _)| key == "jobs") else {
        return Parsed::Value(None);
    };
    match std::mem::replace(&mut pairs[index].1, Json::Null) {
        Json::Object(jobs) => Parsed::Value(Some(Jobs::Object(jobs))),
        Json::Array(jobs) => Parsed::Value(Some(Jobs::Array(jobs))),
        _ => Parsed::Value(None),
    }
}

pub enum JobLookup {
    Missing,
    EmptyBody,
    Value(Json),
}

const OBJECT_PROTO_FUNCTIONS: &[&str] = &[
    "constructor",
    "toString",
    "toLocaleString",
    "valueOf",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
];

const ARRAY_PROTO_FUNCTIONS: &[&str] = &[
    "constructor",
    "toString",
    "toLocaleString",
    "valueOf",
    "hasOwnProperty",
    "isPrototypeOf",
    "propertyIsEnumerable",
    "__defineGetter__",
    "__defineSetter__",
    "__lookupGetter__",
    "__lookupSetter__",
    "at",
    "concat",
    "copyWithin",
    "fill",
    "find",
    "findIndex",
    "findLast",
    "findLastIndex",
    "lastIndexOf",
    "pop",
    "push",
    "reverse",
    "shift",
    "unshift",
    "slice",
    "sort",
    "splice",
    "includes",
    "indexOf",
    "join",
    "keys",
    "entries",
    "values",
    "flat",
    "flatMap",
    "forEach",
    "map",
    "filter",
    "reduce",
    "reduceRight",
    "some",
    "every",
    "toReversed",
    "toSorted",
    "toSpliced",
    "with",
];

fn array_index(key: &str) -> Option<usize> {
    if key.is_empty() || key.len() > 10 || !key.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if key.len() > 1 && key.starts_with('0') {
        return None;
    }
    let value = key.parse::<u32>().ok()?;
    (value < u32::MAX).then_some(value as usize)
}

fn classify_value(value: &Json) -> JobLookup {
    if truthy(value) {
        JobLookup::Value(value.clone())
    } else {
        JobLookup::Missing
    }
}

pub fn find_job(jobs: Option<&Jobs>, id: &str) -> JobLookup {
    match jobs {
        None => find_job(Some(&Jobs::Object(Vec::new())), id),
        Some(Jobs::Object(pairs)) => {
            if let Some((_, value)) = pairs.iter().find(|(key, _)| key == id) {
                return classify_value(value);
            }
            if id == "__proto__" {
                return JobLookup::Value(Json::Object(Vec::new()));
            }
            if OBJECT_PROTO_FUNCTIONS.contains(&id) {
                return JobLookup::EmptyBody;
            }
            JobLookup::Missing
        }
        Some(Jobs::Array(items)) => {
            if id == "length" {
                return if items.is_empty() {
                    JobLookup::Missing
                } else {
                    JobLookup::Value(Json::Number(items.len() as f64))
                };
            }
            if let Some(index) = array_index(id) {
                return items.get(index).map_or(JobLookup::Missing, classify_value);
            }
            if id == "__proto__" {
                return JobLookup::Value(Json::Array(Vec::new()));
            }
            if ARRAY_PROTO_FUNCTIONS.contains(&id) {
                return JobLookup::EmptyBody;
            }
            JobLookup::Missing
        }
    }
}

fn job_field<'a>(job: &'a Json, key: &str) -> Result<Option<&'a str>, ()> {
    match job {
        Json::Null => Err(()),
        Json::Object(_) => Ok(job.get(key).and_then(Json::as_str)),
        _ => Ok(None),
    }
}

fn sortable_iso_timestamp(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.len() < 20 || bytes[bytes.len() - 1] != b'Z' {
        return false;
    }
    for (index, &byte) in bytes.iter().enumerate() {
        let valid = match index {
            4 | 7 => byte == b'-',
            10 => byte == b'T',
            13 | 16 => byte == b':',
            _ if index < 19 => byte.is_ascii_digit(),
            _ => byte.is_ascii_digit() || matches!(byte, b'.' | b'Z'),
        };
        if !valid {
            return false;
        }
    }
    true
}

#[derive(Debug)]
pub enum ListJobsError {
    Internal,
    Fallback,
}

pub fn list_jobs(
    jobs: Option<Jobs>,
    tenant_id: Option<&str>,
    project_id: Option<&str>,
) -> Result<Vec<Json>, ListJobsError> {
    let tenant = tenant_id.filter(|value| !value.is_empty());
    let project = project_id.filter(|value| !value.is_empty());
    let values: Vec<Json> = match jobs {
        None => Vec::new(),
        Some(Jobs::Object(pairs)) => {
            let mut indices: Vec<(u32, Json)> = Vec::new();
            let mut rest: Vec<Json> = Vec::new();
            for (key, value) in pairs {
                match array_index(&key) {
                    Some(index) => indices.push((index as u32, value)),
                    None => rest.push(value),
                }
            }
            indices.sort_by_key(|(index, _)| *index);
            indices
                .into_iter()
                .map(|(_, value)| value)
                .chain(rest)
                .collect()
        }
        Some(Jobs::Array(items)) => items,
    };
    let mut filtered: Vec<Json> = Vec::new();
    for job in values {
        if let Some(wanted) = tenant {
            if job_field(&job, "tenantId").map_err(|_| ListJobsError::Internal)? != Some(wanted) {
                continue;
            }
        }
        if let Some(wanted) = project {
            if job_field(&job, "projectId").map_err(|_| ListJobsError::Internal)? != Some(wanted) {
                continue;
            }
        }
        filtered.push(job);
    }
    if filtered.len() > 1 {
        let dates: Vec<&str> = filtered
            .iter()
            .map(|job| job.get("createdAt").and_then(Json::as_str))
            .collect::<Option<Vec<_>>>()
            .ok_or(ListJobsError::Fallback)?;
        if dates.iter().any(|value| !sortable_iso_timestamp(value)) {
            return Err(ListJobsError::Fallback);
        }
        filtered.sort_by(|a, b| {
            let a = a.get("createdAt").and_then(Json::as_str).unwrap_or("");
            let b = b.get("createdAt").and_then(Json::as_str).unwrap_or("");
            b.cmp(a)
        });
    }
    Ok(filtered)
}

fn open_nofollow(path: &Path) -> Option<File> {
    let mut options = fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    #[cfg(not(target_os = "linux"))]
    if fs::symlink_metadata(path).ok()?.file_type().is_symlink() {
        return None;
    }
    options.open(path).ok()
}

enum PreviewJson {
    Found(Json),
    Missing,
}

fn read_preview_json(path: &Path) -> PreviewJson {
    let Some(file) = open_nofollow(path) else {
        return PreviewJson::Missing;
    };
    let Ok(metadata) = file.metadata() else {
        return PreviewJson::Missing;
    };
    if !metadata.is_file() || metadata.len() > MAX_PREVIEW_JSON_BYTES {
        return PreviewJson::Missing;
    }
    let mut bytes = Vec::new();
    if file
        .take(MAX_PREVIEW_JSON_BYTES + 1)
        .read_to_end(&mut bytes)
        .is_err()
    {
        return PreviewJson::Missing;
    }
    if bytes.len() as u64 > MAX_PREVIEW_JSON_BYTES {
        return PreviewJson::Missing;
    }
    match ordered_json::parse_js(&bytes) {
        Ok(value) => PreviewJson::Found(value),
        Err(ParseError::Invalid | ParseError::Unsupported) => PreviewJson::Missing,
    }
}

pub struct ResolvedArtifact {
    pub full_path: PathBuf,
    pub real_dir: PathBuf,
    pub canonical_cache: PathBuf,
    pub canonical_root: PathBuf,
    pub mime_type: String,
}

struct CheckedArtifact {
    full_path: PathBuf,
    real_dir: PathBuf,
    canonical_cache: PathBuf,
    canonical_root: PathBuf,
}

fn checked_artifact_paths(
    dirs: &Dirs,
    dir: &Path,
    full_path: &Path,
) -> Result<Option<CheckedArtifact>, PreviewFailure> {
    if !paths::is_path_inside(full_path, dir) || !paths::is_path_inside(full_path, &dirs.cache) {
        return Err(PreviewFailure::Path(PathError {
            code: "PATH_ESCAPE",
            message: "Artifact path escaped cache directory".into(),
        }));
    }
    let lstat = match fs::symlink_metadata(full_path) {
        Ok(metadata) => metadata,
        Err(_) => return Ok(None),
    };
    if lstat.file_type().is_symlink() {
        return Err(PreviewFailure::Path(PathError {
            code: "SYMLINK_REJECTED",
            message: "Symlinked cached artifacts are rejected".into(),
        }));
    }
    if !lstat.is_file() {
        return Ok(None);
    }
    let real_dir = fs::canonicalize(dir).map_err(|_| PreviewFailure::Internal)?;
    let real_file = fs::canonicalize(full_path).map_err(|_| PreviewFailure::Internal)?;
    if !paths::is_path_inside(&real_file, &real_dir) {
        return Err(PreviewFailure::Path(PathError {
            code: "PATH_ESCAPE",
            message: "Artifact resolved outside cache directory".into(),
        }));
    }
    let canonical_cache = fs::canonicalize(&dirs.cache).map_err(|_| PreviewFailure::Internal)?;
    let canonical_root = fs::canonicalize(&dirs.root).map_err(|_| PreviewFailure::Internal)?;
    if !paths::is_path_inside(&real_dir, &canonical_cache)
        || !paths::is_path_inside(&real_file, &canonical_cache)
        || !paths::is_path_inside(&real_dir, &canonical_root)
        || !paths::is_path_inside(&real_file, &canonical_root)
    {
        return Err(PreviewFailure::Path(PathError {
            code: "PATH_ESCAPE",
            message: "Artifact resolved outside cache directory".into(),
        }));
    }
    Ok(Some(CheckedArtifact {
        full_path: full_path.to_path_buf(),
        real_dir,
        canonical_cache,
        canonical_root,
    }))
}

pub enum PreviewResolution {
    Ready(ResolvedArtifact),
    NotFound,
}

pub enum PreviewFailure {
    Path(PathError),
    Internal,
}

fn clean_scope(scope: &Scope) -> Result<Scope, PathError> {
    Ok(Scope {
        tenant_id: paths::assert_safe_segment(&scope.tenant_id, "tenantId")?,
        project_id: paths::assert_safe_segment(&scope.project_id, "projectId")?,
    })
}

pub fn resolve_artifact(
    dirs: &Dirs,
    scope: &Scope,
    cache_key: &str,
    file_name: &str,
) -> Result<PreviewResolution, PreviewFailure> {
    let safe_name = paths::assert_safe_file_name(file_name).map_err(PreviewFailure::Path)?;
    let clean = clean_scope(scope).map_err(PreviewFailure::Path)?;
    let dir = paths::scoped_cache_dir(dirs, &clean, cache_key).map_err(PreviewFailure::Path)?;
    let preview_file = dir.join("preview.json");
    if !paths::is_path_inside(&preview_file, &dir) {
        return Ok(PreviewResolution::NotFound);
    }
    let full_path = dir.join(&safe_name);
    let payload = match read_preview_json(&preview_file) {
        PreviewJson::Found(payload) => payload,
        PreviewJson::Missing => return Ok(PreviewResolution::NotFound),
    };
    if payload.as_object().is_none() {
        return Ok(PreviewResolution::NotFound);
    }
    if payload.get("cacheKey").and_then(Json::as_str) != Some(cache_key) {
        return Ok(PreviewResolution::NotFound);
    }
    if payload.get("tenantId").and_then(Json::as_str) != Some(clean.tenant_id.as_str()) {
        return Ok(PreviewResolution::NotFound);
    }
    if payload.get("projectId").and_then(Json::as_str) != Some(clean.project_id.as_str()) {
        return Ok(PreviewResolution::NotFound);
    }
    let Some(artifacts) = payload.get("artifacts").and_then(Json::as_array) else {
        return Ok(PreviewResolution::NotFound);
    };
    let Some(declared) = artifacts.iter().find(|artifact| {
        truthy(artifact)
            && artifact.get("fileName").and_then(Json::as_str) == Some(safe_name.as_str())
    }) else {
        return Ok(PreviewResolution::NotFound);
    };
    let Some(checked) = checked_artifact_paths(dirs, &dir, &full_path)? else {
        return Ok(PreviewResolution::NotFound);
    };
    let mime_type = match declared.get("mimeType") {
        Some(Json::String(text)) => text.clone(),
        Some(Json::String16(_)) => return Err(PreviewFailure::Internal),
        _ => "application/octet-stream".to_owned(),
    };
    Ok(PreviewResolution::Ready(ResolvedArtifact {
        full_path: checked.full_path,
        real_dir: checked.real_dir,
        canonical_cache: checked.canonical_cache,
        canonical_root: checked.canonical_root,
        mime_type,
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn install_state_fallbacks_and_install_lookup() {
        let root = std::env::temp_dir().join(format!("mso-artcraft-state-{}", std::process::id()));
        let dirs = super::paths::dirs(Some(root.to_string_lossy().as_ref()));
        let state = match read_install_state(&dirs) {
            Parsed::Value(state) => state,
            Parsed::Unsupported => panic!("unexpected"),
        };
        assert_eq!(state.manifest_version, manifest::version());
        assert!(state.app("photocraft").is_none());
        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn prototype_lookup_matches_javascript_object_semantics() {
        let jobs = Jobs::Object(vec![(
            "ac_1".into(),
            Json::object(vec![("id", Json::string("ac_1"))]),
        )]);
        assert!(matches!(
            find_job(Some(&jobs), "__proto__"),
            JobLookup::Value(Json::Object(_))
        ));
        assert!(matches!(
            find_job(Some(&jobs), "constructor"),
            JobLookup::EmptyBody
        ));
        assert!(matches!(
            find_job(Some(&jobs), "missing"),
            JobLookup::Missing
        ));
        assert!(matches!(find_job(Some(&jobs), "ac_1"), JobLookup::Value(_)));
        let array = Jobs::Array(Vec::new());
        for method in ["toReversed", "toSorted", "toSpliced", "with"] {
            assert!(matches!(
                find_job(Some(&array), method),
                JobLookup::EmptyBody
            ));
        }
    }

    #[test]
    fn jobs_missing_created_at_uses_bun_fallback() {
        let jobs = Jobs::Object(vec![
            (
                "a".into(),
                Json::object(vec![(
                    "createdAt",
                    Json::string("2026-01-01T00:00:00.000Z"),
                )]),
            ),
            ("b".into(), Json::object(vec![])),
        ]);
        assert!(matches!(
            list_jobs(Some(jobs), None, None),
            Err(ListJobsError::Fallback)
        ));
    }

    #[test]
    fn jobs_filter_and_sort_newest_first() {
        let jobs = Jobs::Object(vec![
            (
                "a".into(),
                Json::object(vec![
                    ("id", Json::string("a")),
                    ("tenantId", Json::string("t1")),
                    ("projectId", Json::string("p1")),
                    ("createdAt", Json::string("2026-01-01T00:00:00.000Z")),
                ]),
            ),
            (
                "b".into(),
                Json::object(vec![
                    ("id", Json::string("b")),
                    ("tenantId", Json::string("t2")),
                    ("projectId", Json::string("p1")),
                    ("createdAt", Json::string("2026-01-02T00:00:00.000Z")),
                ]),
            ),
        ]);
        let all = list_jobs(Some(jobs.clone()), None, None).unwrap();
        assert_eq!(all[0].get("id").and_then(Json::as_str), Some("b"));
        let scoped = list_jobs(Some(jobs), Some("t1"), Some("")).unwrap();
        assert_eq!(scoped.len(), 1);
        assert_eq!(scoped[0].get("id").and_then(Json::as_str), Some("a"));
    }

    #[test]
    fn timestamp_fast_path_accepts_only_utc_iso_shape() {
        assert!(sortable_iso_timestamp("2026-01-01T00:00:00.000Z"));
        assert!(!sortable_iso_timestamp("2026-01-01T00:00:00.000+05:00"));
        assert!(!sortable_iso_timestamp("2026-01-01T00:00:00.000-05:00"));
        assert!(!sortable_iso_timestamp("a"));
    }
}
