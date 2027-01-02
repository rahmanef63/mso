//! Read the same raw generation for the revision and both projections.
//! lib/surfaces/{registry-store,config}.ts own the admission rules.
use crate::reads::js_space;
use reqwest::Url;
use serde_json::Value;
use std::{
    env,
    path::{Path, PathBuf},
};

const MAX: usize = 16_384;

pub(super) struct Registry {
    pub revision: String,
    pub configurable: bool,
    pub entries: Vec<Value>,
}

impl Registry {
    pub fn read() -> Result<Self, ()> {
        let (raw, configurable) = match env::var("MSO_SURFACE_APPS_JSON") {
            Ok(text) => (text, false),
            Err(env::VarError::NotPresent) => (disk()?, true),
            Err(_) => return Err(()),
        };
        Ok(Self::parse(&raw, configurable))
    }

    /// `configuredSurfaceApps`: read the same file with its tolerant error rules.
    /// A final symlink or a file not owned by this user is ambiguous and fails safe.
    pub fn configured() -> Result<Self, ()> {
        Ok(Self::parse(&configured_raw()?, false))
    }

    pub fn parse(raw: &str, configurable: bool) -> Self {
        use ring::digest::{digest, SHA256};
        use std::fmt::Write;
        let mut revision = String::with_capacity(64);
        for b in digest(&SHA256, raw.as_bytes()).as_ref() {
            write!(revision, "{b:02x}").unwrap();
        }
        let entries = if raw.len() <= MAX {
            serde_json::from_str::<Vec<Value>>(raw).unwrap_or_default()
        } else {
            Vec::new()
        };
        Self {
            revision,
            configurable,
            entries,
        }
    }

    pub fn apps(&self) -> Vec<App> {
        let mut seen = std::collections::HashSet::new();
        self.entries
            .iter()
            .take(16)
            .filter_map(App::parse)
            .filter(|app| seen.insert(app.id.clone()))
            .collect()
    }
}

fn expand_path(home: &Path, setting: &str) -> Result<PathBuf, ()> {
    let path = match setting.trim_matches(js_space) {
        "" => home.join(".mso/surface-apps.json"),
        "~" => home.to_path_buf(),
        s if s.starts_with("~/") => home.join(s[2..].trim_start_matches('/')),
        s => PathBuf::from(s),
    };
    // Mirror path.resolve before the no-follow open, including relative overrides.
    let mut absolute = PathBuf::new();
    for part in std::env::current_dir()
        .map_err(|_| ())?
        .join(path)
        .components()
    {
        if part == std::path::Component::ParentDir {
            absolute.pop();
        } else {
            absolute.push(part);
        }
    }
    Ok(absolute)
}

#[cfg(target_os = "linux")]
fn disk() -> Result<String, ()> {
    use nix::{fcntl::OFlag, unistd::getuid};

    use std::{
        fs::OpenOptions,
        io::{ErrorKind, Read},
        os::unix::fs::{MetadataExt, OpenOptionsExt},
    };
    let home = PathBuf::from(crate::config::owner_home().ok_or(())?);
    let setting = env::var_os("MSO_SURFACE_APPS_FILE")
        .unwrap_or_default()
        .into_string()
        .map_err(|_| ())?;
    let absolute = expand_path(&home, &setting)?;
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits())
        .open(absolute)
    {
        Ok(f) => f,
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok("[]".into()),
        Err(_) => return Err(()),
    };
    let meta = file.metadata().map_err(|_| ())?;
    if !meta.is_file() || meta.uid() != getuid().as_raw() || meta.len() > MAX as u64 {
        return Err(());
    }
    let mut bytes = Vec::new();
    file.take(MAX as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| ())?;
    if bytes.len() > MAX {
        return Err(());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(not(target_os = "linux"))]
fn disk() -> Result<String, ()> {
    Err(())
}

pub(super) fn configured_raw() -> Result<String, ()> {
    match env::var("MSO_SURFACE_APPS_JSON") {
        Ok(text) => Ok(text),
        Err(env::VarError::NotPresent) => disk_configured(),
        Err(_) => Err(()),
    }
}

#[cfg(target_os = "linux")]
fn disk_configured() -> Result<String, ()> {
    use nix::{fcntl::OFlag, unistd::getuid};
    use std::{
        fs::OpenOptions,
        io::{ErrorKind, Read},
        os::unix::fs::{MetadataExt, OpenOptionsExt},
    };
    let home = PathBuf::from(crate::config::owner_home().ok_or(())?);
    let setting = env::var_os("MSO_SURFACE_APPS_FILE")
        .unwrap_or_default()
        .into_string()
        .map_err(|_| ())?;
    let absolute = expand_path(&home, &setting)?;
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits())
        .open(&absolute)
    {
        Ok(f) => f,
        // Bun follows a final symlink here; refuse it alone and let Bun judge.
        Err(e) if e.raw_os_error() == Some(nix::libc::ELOOP) => return Err(()),
        Err(e) if e.kind() == ErrorKind::NotFound => return Ok("[]".into()),
        Err(_) => return Ok("[]".into()),
    };
    let meta = match file.metadata() {
        Ok(meta) => meta,
        Err(_) => return Ok("[]".into()),
    };
    if !meta.is_file() {
        return Ok("[]".into());
    }
    if meta.uid() != getuid().as_raw() {
        return Err(());
    }
    if meta.len() > MAX as u64 {
        return Ok("[]".into());
    }
    let mut bytes = Vec::new();
    if file.take(MAX as u64 + 1).read_to_end(&mut bytes).is_err() {
        return Ok("[]".into());
    }
    if bytes.len() > MAX {
        return Ok("[]".into());
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

#[cfg(not(target_os = "linux"))]
fn disk_configured() -> Result<String, ()> {
    Err(())
}

fn text(v: &Value) -> Option<String> {
    let s = v.as_str()?.trim_matches(js_space);
    (!s.is_empty() && s.encode_utf16().count() <= 240).then(|| s.into())
}

fn sandbox_token(s: &str) -> bool {
    matches!(
        s,
        "allow-downloads"
            | "allow-forms"
            | "allow-modals"
            | "allow-orientation-lock"
            | "allow-pointer-lock"
            | "allow-popups"
            | "allow-popups-to-escape-sandbox"
            | "allow-presentation"
            | "allow-same-origin"
            | "allow-scripts"
    )
}

fn plain(u: &Url) -> bool {
    u.username().is_empty()
        && u.password().is_none()
        && u.query().unwrap_or_default().is_empty()
        && u.fragment().unwrap_or_default().is_empty()
}

fn path(s: &str, auth: bool) -> Option<String> {
    if !s.starts_with('/')
        || s.starts_with("//")
        || s.encode_utf16().count() > 768
        || s.bytes().any(|b| b == b'\\' || b < 32)
    {
        return None;
    }
    let url = Url::parse("https://surface.invalid").ok()?.join(s).ok()?;
    if !url.fragment().unwrap_or_default().is_empty() {
        return None;
    }
    match url.query() {
        Some(q) if !q.is_empty() => auth.then(|| format!("{}?{q}", url.path())),
        _ => Some(url.path().into()),
    }
}

pub(super) struct App {
    pub id: String,
    pub title: String,
    pub description: String,
    pub origin: Url,
    pub start: String,
    pub renderer: String,
    pub shell: bool,
    pub workflow: bool,
    pub session: bool,
    pub session_port: Option<String>,
    pub sandbox: Option<String>,
    pub login: Option<String>,
    pub reason: Option<String>,
}

impl App {
    fn parse(v: &Value) -> Option<Self> {
        let id = text(&v["id"])?;
        if !crate::catalog::valid_id(&id)
            || !matches!(v["presentation"].as_str()?, "inline" | "fullscreen" | "pip")
            || !matches!(
                v["environment"].as_str()?,
                "development" | "preview" | "production" | "other"
            )
            || v.get("project").is_some_and(|p| text(p).is_none())
        {
            return None;
        }
        let renderer = v["renderer"].as_str()?;
        if !matches!(renderer, "iframe" | "remote") {
            return None;
        }
        let placements: &[Value] = match v.get("placements") {
            None => &[],
            Some(list) => list.as_array()?,
        };
        if placements
            .iter()
            .any(|p| !matches!(p.as_str(), Some("workflows" | "n8n" | "mcp-page" | "shell")))
        {
            return None;
        }
        let shell = placements.iter().any(|p| p == "shell");
        let shell_only = shell && placements.len() == 1;
        let origin = Url::parse(v["origin"].as_str()?).ok()?;
        if !(origin.scheme() == "https"
            || (shell_only && renderer == "remote" && origin.scheme() == "http"))
            || !plain(&origin)
            || origin.path() != "/"
        {
            return None;
        }
        let sandbox = v["sandbox"].as_str().map(|s| s.trim_matches(js_space));
        if sandbox.is_some_and(|s| {
            s.encode_utf16().count() > 240
                || !s
                    .split(js_space)
                    .filter(|t| !t.is_empty())
                    .all(sandbox_token)
        }) {
            return None;
        }
        let mut session_port = None;
        if let Some(raw) = v.get("sessionUpstream") {
            // TS uses String(value). Only a string or nested singleton
            // array can stringify to the required loopback origin.
            let mut value = raw;
            while let Some([one]) = value.as_array().map(Vec::as_slice) {
                value = one;
            }
            let target = Url::parse(value.as_str()?).ok()?;
            if !shell_only
                || renderer != "iframe"
                || target.scheme() != "http"
                || !plain(&target)
                || target.port().is_none()
                || target.path() != "/"
                || !matches!(target.host_str()?, "127.0.0.1" | "localhost" | "[::1]")
            {
                return None;
            }
            session_port = target.port().map(|port| port.to_string());
        }
        Some(Self {
            id,
            title: text(&v["title"])?,
            description: text(&v["description"]).unwrap_or_default(),
            origin,
            start: path(v["startPath"].as_str()?, false)?,
            renderer: renderer.into(),
            shell,
            workflow: placements.iter().any(|p| p == "workflows" || p == "n8n"),
            session: v.get("sessionUpstream").is_some(),
            session_port,
            sandbox: sandbox.map(String::from),
            login: match v.get("externalAuthPath") {
                Some(p) => Some(path(p.as_str()?, true)?),
                None => None,
            },
            reason: text(&v["reason"]),
        })
    }

    pub fn n8n(input: &str) -> Option<Self> {
        let raw = input.trim_matches(js_space);
        let origin = Url::parse(raw).ok()?;
        let start = origin.path();
        let tail = raw
            .split_once("://")
            .map_or_else(|| raw.get(2..).unwrap_or_default(), |(_, t)| t);
        let raw_path = tail.split_once('/').map_or("", |(_, p)| p);
        if origin.scheme() != "https"
            || !plain(&origin)
            || start.starts_with("//")
            || start.len() > 768
            || raw_path.split('/').any(|part| matches!(part, "." | ".."))
        {
            return None;
        }
        Some(Self {
            id: "n8n".into(),
            title: "n8n".into(),
            description: "n8n automation editor".into(),
            start: start.into(),
            origin,
            renderer: "iframe".into(),
            shell: false,
            workflow: true,
            session: false,
            session_port: None,
            sandbox: Some("allow-scripts allow-same-origin allow-forms allow-downloads".into()),
            login: None,
            reason: None,
        })
    }
}
