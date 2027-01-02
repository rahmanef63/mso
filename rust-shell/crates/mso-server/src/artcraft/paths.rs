//! Path, storage layout and scope guards from `lib/artcraft/paths.ts`.

use ring::digest::{digest, SHA256};
use std::{
    fs::DirBuilder,
    path::{Component, Path, PathBuf},
};

#[derive(Debug, Clone)]
pub struct PathError {
    #[allow(dead_code)]
    pub code: &'static str,
    pub message: String,
}

impl PathError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }
}

#[derive(Clone, Debug)]
pub struct Dirs {
    pub root: PathBuf,
    pub downloads: PathBuf,
    pub apps: PathBuf,
    pub state: PathBuf,
    pub queue: PathBuf,
    pub cache: PathBuf,
    pub staging: PathBuf,
    pub revisions: PathBuf,
    pub install_state_file: PathBuf,
    pub jobs_state_file: PathBuf,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Scope {
    pub tenant_id: String,
    pub project_id: String,
}

pub fn trim_js(value: &str) -> &str {
    value.trim_matches(crate::reads::js_space)
}

pub fn resolve_path(raw: &str) -> PathBuf {
    let path = Path::new(raw);
    let mut out = if path.is_absolute() {
        PathBuf::from("/")
    } else {
        std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"))
    };
    for component in path.components() {
        match component {
            Component::RootDir => out = PathBuf::from("/"),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(name) => out.push(name),
            Component::Prefix(_) => {}
        }
    }
    out
}

pub fn resolve_root(override_root: Option<&str>) -> PathBuf {
    let configured = match override_root {
        Some(value) => value.to_owned(),
        None => std::env::var("MSO_ARTCRAFT_DIR").unwrap_or_default(),
    };
    let raw = trim_js(&configured);
    if raw.is_empty() {
        let cwd = std::env::current_dir()
            .map(|path| path.to_string_lossy().into_owned())
            .unwrap_or_else(|_| "/".to_owned());
        return resolve_path(&format!("{cwd}/.mso/artcraft"));
    }
    resolve_path(raw)
}

pub fn dirs(override_root: Option<&str>) -> Dirs {
    let root = resolve_root(override_root);
    let state = root.join("state");
    let queue = root.join("queue");
    Dirs {
        root: root.clone(),
        downloads: root.join("downloads"),
        apps: root.join("apps"),
        state: state.clone(),
        queue: queue.clone(),
        cache: root.join("cache"),
        staging: root.join("staging"),
        revisions: root.join("revisions"),
        install_state_file: state.join("install-state.json"),
        jobs_state_file: state.join("jobs.json"),
    }
}

fn mkdir_private(path: &Path) -> std::io::Result<()> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::DirBuilderExt;
        builder.mode(0o700);
    }
    builder.create(path)
}

pub fn ensure_dirs(dirs: &Dirs) -> std::io::Result<()> {
    for dir in [
        &dirs.root,
        &dirs.downloads,
        &dirs.apps,
        &dirs.state,
        &dirs.queue,
        &dirs.cache,
        &dirs.staging,
        &dirs.revisions,
    ] {
        mkdir_private(dir)?;
    }
    Ok(())
}

pub fn hex(bytes: &[u8]) -> String {
    let mut out = String::with_capacity(bytes.len() * 2);
    for byte in bytes {
        out.push_str(&format!("{byte:02x}"));
    }
    out
}

pub fn scope_hash(value: &str) -> String {
    let digest = digest(&SHA256, value.as_bytes());
    hex(&digest.as_ref()[..12])
}

pub fn is_path_inside(candidate: &Path, parent: &Path) -> bool {
    let candidate = resolve_path(&candidate.to_string_lossy());
    let parent = resolve_path(&parent.to_string_lossy());
    if candidate == parent {
        return true;
    }
    match candidate.strip_prefix(&parent) {
        Ok(rest) => {
            let rel = rest.to_string_lossy();
            !rel.starts_with("..")
        }
        Err(_) => false,
    }
}

fn safe_segment_regex(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 128 {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub fn assert_safe_segment(value: &str, label: &str) -> Result<String, PathError> {
    let clean = trim_js(value);
    if !safe_segment_regex(clean) || clean == "." || clean == ".." {
        return Err(PathError::new(
            "INVALID_NAME",
            format!("Invalid {label}: \"{value}\""),
        ));
    }
    Ok(clean.to_owned())
}

pub fn assert_safe_file_name(value: &str) -> Result<String, PathError> {
    let clean = trim_js(value);
    if clean.is_empty()
        || clean.contains('/')
        || clean.contains('\\')
        || clean.contains('\0')
        || clean == "."
        || clean == ".."
    {
        return Err(PathError::new(
            "INVALID_FILENAME",
            format!("Unsafe file name: \"{value}\""),
        ));
    }
    Ok(clean.to_owned())
}

pub fn normalize_scope(
    tenant_id: Option<&str>,
    project_id: Option<&str>,
) -> Result<Scope, PathError> {
    let tenant = tenant_id
        .map(trim_js)
        .filter(|value| !value.is_empty())
        .unwrap_or("default-tenant");
    let project = project_id
        .map(trim_js)
        .filter(|value| !value.is_empty())
        .unwrap_or("default-project");
    let tenant_id = assert_safe_segment(tenant, "tenantId")?;
    let project_id = assert_safe_segment(project, "projectId")?;
    Ok(Scope {
        tenant_id,
        project_id,
    })
}

pub fn scoped_cache_dir(dirs: &Dirs, scope: &Scope, cache_key: &str) -> Result<PathBuf, PathError> {
    let safe_key = assert_safe_segment(cache_key, "cacheKey")?;
    let target = dirs
        .cache
        .join(scope_hash(&scope.tenant_id))
        .join(scope_hash(&scope.project_id))
        .join(safe_key);
    if !is_path_inside(&target, &dirs.cache) {
        return Err(PathError::new(
            "PATH_ESCAPE",
            "Cache directory escaped root",
        ));
    }
    Ok(target)
}
