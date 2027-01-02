//! Shared owner-store path resolution and `pinSecurityStorePath` behavior from
//! `lib/owner-store-path.js` and `lib/security-store-path.ts`.
use std::{
    env,
    fs::{self, File},
    os::unix::fs::MetadataExt,
    path::{Component, Path, PathBuf},
};

const STORE_ENV: [&str; 18] = [
    "OS_DEVICE_STORE",
    "OS_MCP_STORE",
    "OS_INFRA_STORE",
    "OS_MEMORY_STORE",
    "OS_MCP_ACTIVITY_LOG",
    "OS_A2A_STORE",
    "OS_A2A_TASK_STORE",
    "OS_A2A_CREDENTIAL_STORE",
    "OS_A2A_INBOUND_TOKEN_STORE",
    "OS_A2A_LOCAL_AUTH_STORE",
    "OS_LOCAL_AGENT_MESSAGE_STORE",
    "OS_LOCAL_AGENT_PRESENCE_STORE",
    "OS_CONFIG_STORE",
    "OS_PREFS_PATH",
    "OS_SKILL_MEMORY_STORE",
    "MSO_SURFACE_APPS_FILE",
    "OS_MANAGED_DOMAINS_STORE",
    "OS_SHELL_APP_DOMAINS_STORE",
];
const DIRECTORY_ENV: [&str; 5] = [
    "OS_TOOL_FORGE_DIR",
    "OS_AGENT_MEMORY_DIR",
    "OS_AGENT_SESSIONS_DIR",
    "OS_PROJECT_AGENT_TASKS_DIR",
    "OS_AGENT_PROFILES_DIR",
];

pub(crate) fn expand_owner_store_path(value: &str, home: &str) -> Result<String, ()> {
    if value.contains('\0') {
        return Err(());
    }
    if value == "~" {
        return Ok(home.to_owned());
    }
    if let Some(rest) = value.strip_prefix("~/") {
        return Ok(crate::status::join_home(home, rest));
    }
    Ok(value.to_owned())
}

pub(crate) fn resolve_path(raw: &str) -> Result<PathBuf, ()> {
    if raw.contains('\0') {
        return Err(());
    }
    let joined = if Path::new(raw).is_absolute() {
        PathBuf::from(raw)
    } else {
        env::current_dir().map_err(|_| ())?.join(raw)
    };
    let mut out = PathBuf::new();
    for component in joined.components() {
        match component {
            Component::RootDir => out.push("/"),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(part) => out.push(part),
            Component::Prefix(_) => return Err(()),
        }
    }
    Ok(out)
}

fn valid_store_filename(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 221
        && name != "."
        && name != ".."
        && name
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
}

fn allowed_roots(home: &str) -> Vec<PathBuf> {
    let mut roots: Vec<String> = Vec::new();
    roots.push(home.to_owned());
    if let Ok(raw) = env::var("OS_FS_WRITE_ROOTS") {
        for entry in raw.split(':').filter(|entry| !entry.is_empty()) {
            roots.push(entry.to_owned());
        }
    }
    for key in STORE_ENV {
        if let Ok(value) = env::var(key) {
            if !value.is_empty() {
                if let Ok(expanded) = expand_owner_store_path(&value, home) {
                    if let Ok(resolved) = resolve_path(&expanded) {
                        if let Some(parent) = resolved.parent() {
                            roots.push(parent.to_string_lossy().into_owned());
                        }
                    }
                }
            }
        }
    }
    for key in DIRECTORY_ENV {
        if let Ok(value) = env::var(key) {
            if !value.is_empty() {
                if let Ok(expanded) = expand_owner_store_path(&value, home) {
                    if let Ok(resolved) = resolve_path(&expanded) {
                        roots.push(resolved.to_string_lossy().into_owned());
                    }
                }
            }
        }
    }
    if env::var("VITEST")
        .ok()
        .is_some_and(|value| !value.is_empty())
    {
        roots.push(env::temp_dir().to_string_lossy().into_owned());
    }
    roots
        .into_iter()
        .filter_map(|root| resolve_path(&expand_owner_store_path(&root, home).ok()?).ok())
        .collect()
}

fn open_directory_chain(parent: &Path) -> Result<File, ()> {
    use nix::{
        errno::Errno,
        fcntl::{openat, OFlag},
        sys::stat::{mkdirat, Mode},
    };
    let parts: Vec<_> = parent
        .components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_os_string()),
            _ => None,
        })
        .collect();
    if parts.len() > 128 {
        return Err(());
    }
    let flags = OFlag::O_RDONLY | OFlag::O_DIRECTORY | OFlag::O_NOFOLLOW | OFlag::O_CLOEXEC;
    let mut directory = File::open("/").map_err(|_| ())?;
    for part in parts {
        let name = part.to_string_lossy();
        if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', '\0']) {
            return Err(());
        }
        let mut opened = openat(&directory, name.as_ref(), flags, Mode::empty());
        if matches!(opened, Err(Errno::ENOENT)) {
            match mkdirat(&directory, name.as_ref(), Mode::from_bits_truncate(0o700)) {
                Ok(()) | Err(Errno::EEXIST) => {}
                Err(_) => return Err(()),
            }
            opened = openat(&directory, name.as_ref(), flags, Mode::empty());
        }
        directory = File::from(opened.map_err(|_| ())?);
    }
    Ok(directory)
}

pub(crate) struct PinnedStore {
    pub(crate) directory: File,
    pub(crate) file_name: String,
}

pub(crate) fn pin_security_store_path(store_path: &Path, home: &str) -> Result<PinnedStore, ()> {
    let expanded = expand_owner_store_path(&store_path.to_string_lossy(), home)?;
    let absolute = resolve_path(&expanded)?;
    let file_name = absolute
        .file_name()
        .and_then(|name| name.to_str())
        .ok_or(())?
        .to_owned();
    if !valid_store_filename(&file_name) {
        return Err(());
    }
    let absolute_text = absolute.to_string_lossy().into_owned();
    let allowed = allowed_roots(home)
        .into_iter()
        .any(|root| absolute_text.starts_with(&format!("{}/", root.to_string_lossy())));
    if !allowed {
        return Err(());
    }
    let parent = absolute.parent().ok_or(())?;
    let directory = open_directory_chain(parent)?;
    let meta = directory.metadata().map_err(|_| ())?;
    if !meta.is_dir()
        || meta.uid() != nix::unistd::Uid::current().as_raw()
        || meta.mode() & 0o022 != 0
    {
        return Err(());
    }
    let real = fs::read_link(format!(
        "/proc/self/fd/{}",
        std::os::unix::io::AsRawFd::as_raw_fd(&directory)
    ))
    .map_err(|_| ())?;
    if real != parent {
        return Err(());
    }
    Ok(PinnedStore {
        directory,
        file_name,
    })
}
