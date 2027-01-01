//! File reads: `GET /api/v1/fs/read`, `usage`, `list`, `search` and `raw`.
//!
//! Used by the shell host and by `mso-server`. The rules are those of `lib/host/fs.ts`,
//! `fs-enumeration.ts` and `paths.ts`, checked in the same order, so a refusal is the same
//! refusal. For every request Bun checks the session, counts it against the per-device limit
//! and names the read roots; nothing about them is configured here twice. A request that Bun
//! does not grant in full goes to Bun, which decides it alone.

#[cfg(target_os = "linux")]
mod enumerate;
#[cfg(target_os = "linux")]
mod raw;
#[cfg(not(target_os = "linux"))]
#[path = "fs_files/elsewhere.rs"]
mod raw;

use std::io;
use std::path::Path;
use std::sync::Arc;

use crate::native_auth::{self, FileGrant};
use crate::origin::HostOrigin;
use crate::proxy::{json_error, ForwardRequest, ProxyResponse, MAX_UPSTREAM_BYTES};

pub use raw::{FileStream, StreamSlot};

pub const READ: &str = "/api/v1/fs/read";
pub const USAGE: &str = "/api/v1/fs/usage";
pub const LIST: &str = "/api/v1/fs/list";
pub const SEARCH: &str = "/api/v1/fs/search";
pub const RAW: &str = "/api/v1/fs/raw";
pub const ROUTES: [&str; 5] = [READ, USAGE, LIST, SEARCH, RAW];

pub fn is_file_read(path: &str) -> bool {
    ROUTES.contains(&path)
}

pub enum FileAnswer {
    Reply(ProxyResponse),
    Stream(FileStream),
    /// Bun answers. A thumbnail keeps its slot until Bun is done.
    Bun(Option<StreamSlot>),
}

/// Answers file reads for one server.
pub struct FileReads {
    bun: Option<HostOrigin>,
    streams: Arc<raw::Streams>,
}

impl FileReads {
    pub fn new(bun: Option<HostOrigin>) -> Self {
        Self { bun, streams: Arc::default() }
    }

    pub fn bun(&self) -> Option<&HostOrigin> {
        self.bun.as_ref()
    }

    pub fn respond(&self, request: &ForwardRequest<'_>, range: Option<&str>) -> FileAnswer {
        let (path, query) = request.target.split_once('?').unwrap_or((request.target, ""));
        if !cfg!(target_os = "linux")
            || request.method != "GET"
            || !is_file_read(path)
            || !request.body.is_empty()
            // Bun parses the target as a URL. Leave it anything that parsing would rewrite.
            || request.target.bytes().any(|b| !b.is_ascii_graphic() || b == b'#')
        {
            return FileAnswer::Bun(None);
        }
        let requested = param(query, if path == SEARCH { "root" } else { "path" });
        // `/proc/self` and its links mean the process that reads them.
        if requested.as_deref().is_some_and(|raw| raw.split('/').any(|name| name == "proc")) {
            return FileAnswer::Bun(None);
        }
        let grant = match native_auth::file_grant(self.bun.as_ref(), path, request.cookie) {
            FileGrant::Allowed(grant) => grant,
            FileGrant::Unauthorized => return FileAnswer::Reply(error(401, "unauthorized")),
            FileGrant::Limited if path == READ => {
                return FileAnswer::Reply(error(429, "Too many read requests, slow down"))
            }
            FileGrant::Limited => return FileAnswer::Reply(error(429, "rate_limited")),
            FileGrant::Unknown => return FileAnswer::Bun(None),
        };
        let Some(policy) = FilePolicy::parse(&grant) else { return FileAnswer::Bun(None) };
        if path == RAW {
            return self.raw(&policy, &grant, query, &requested.unwrap_or_default(), range);
        }
        FileAnswer::Reply(match text_answer(path, policy, query, requested) {
            // The host has never passed on more than this, whoever wrote it.
            Ok(body) if body.len() > MAX_UPSTREAM_BYTES => json_error(502, "upstream_response_too_large"),
            Ok(body) => json(200, body),
            Err(error) => refusal(path, error),
        })
    }

    fn raw(&self, policy: &FilePolicy, grant: &str, query: &str, requested: &str, range: Option<&str>) -> FileAnswer {
        if requested.is_empty() {
            return FileAnswer::Reply(error(400, "path required"));
        }
        let Some(reader) = param(grant, "reader") else { return FileAnswer::Bun(None) };
        let Some(slot) = self.streams.admit(&reader) else {
            return FileAnswer::Reply(error(429, "file_streams_busy"));
        };
        let range = range.map(str::trim).filter(|range| !range.is_empty());
        if range.is_none() && param(query, "thumb").as_deref() == Some("1") {
            return FileAnswer::Bun(Some(slot));
        }
        raw::answer(policy, requested, range, slot).unwrap_or_else(|error| {
            FileAnswer::Reply(match refusal(RAW, error) {
                // This route reports a fault as a missing file.
                fault if fault.status == 500 => json(404, r#"{"error":"Not found"}"#.into()),
                reply => reply,
            })
        })
    }
}

fn text_answer(
    route: &str,
    policy: FilePolicy,
    query: &str,
    requested: Option<String>,
) -> Result<String, FileError> {
    match route {
        READ => read_text(&policy, requested.as_deref().unwrap_or("~")).map(|text| json_string(&text)),
        USAGE => usage(&policy, requested.as_deref().unwrap_or(policy.usage_default())),
        #[cfg(target_os = "linux")]
        LIST => enumerate::list(policy, requested.unwrap_or_else(|| "~".into())),
        #[cfg(target_os = "linux")]
        SEARCH => enumerate::search(policy, param(query, "q").unwrap_or_default(), requested),
        _ => {
            let _ = query;
            Err(io::Error::from(io::ErrorKind::Unsupported).into())
        }
    }
}

fn error(status: u16, message: &str) -> ProxyResponse {
    json(status, format!("{{\"error\":{}}}", json_string(message)))
}

fn json(status: u16, body: String) -> ProxyResponse {
    ProxyResponse {
        status,
        content_type: "application/json".into(),
        extra_headers: vec![
            ("X-MSO-Native-Handler".into(), "fs_files".into()),
            ("Cache-Control".into(), "no-store".into()),
        ],
        body: body.into_bytes(),
    }
}

/// `HostError` texts reach the client. Any other error keeps its path in the log only.
#[derive(Debug)]
pub enum FileError {
    /// 400
    Refused(&'static str),
    /// A budget, with its own status.
    Limit(u16, &'static str),
    Io(io::Error),
}

impl From<io::Error> for FileError {
    fn from(error: io::Error) -> Self {
        Self::Io(error)
    }
}

const ENOENT: i32 = 2;
const EPERM: i32 = 1;
const EACCES: i32 = 13;
const ENOTDIR: i32 = 20;
const OUTSIDE: FileError = FileError::Refused("Path outside readable roots");
const CREDENTIAL: FileError = FileError::Refused("Access to credential/sensitive files is blocked");

/// `apiError` in lib/host/api-error.ts.
fn refusal(route: &str, error: FileError) -> ProxyResponse {
    let (status, message) = match error {
        FileError::Refused(message) => (400, message),
        FileError::Limit(status, message) => (status, message),
        FileError::Io(error) => match error.raw_os_error() {
            Some(ENOENT | ENOTDIR) => (404, "Not found"),
            Some(EACCES | EPERM) => (403, "Permission denied"),
            _ => {
                eprintln!("[{route}] {error}");
                (500, "Operation failed")
            }
        },
    };
    self::error(status, message)
}

/// What Bun says about the file API for this request.
#[derive(Debug, Clone)]
pub struct FilePolicy {
    home: String,
    cwd: String,
    /// As configured (`OS_FS_READ_ROOTS`), with `~` expanded.
    roots: Vec<String>,
    credentials: mso_credential_policy::PathPolicy,
}

impl FilePolicy {
    pub fn new(home: &str, cwd: &str, roots: Vec<String>) -> Self {
        Self {
            home: home.to_owned(),
            cwd: cwd.to_owned(),
            roots,
            credentials: mso_credential_policy::PathPolicy::for_file_api(Path::new(home), false),
        }
    }

    fn parse(raw: &str) -> Option<Self> {
        // `OS_FS_ALLOW_SENSITIVE=1` arrives as another name for the home, so a host that does not
        // know the setting leaves the request to Bun.
        let (home, sensitive) = match param(raw, "home") {
            Some(home) => (home, false),
            None => (param(raw, "home-with-sensitive")?, true),
        };
        let cwd = param(raw, "cwd")?;
        let roots: Vec<String> = pairs(raw).filter(|(name, _)| name == "root").map(|(_, root)| root).collect();
        let absolute = |path: &str| path.starts_with('/') && !path.contains(['\0', char::REPLACEMENT_CHARACTER]);
        let policy = (absolute(&home) && absolute(&cwd) && !roots.is_empty()).then(|| Self::new(&home, &cwd, roots))?;
        Some(if sensitive { policy.with_sensitive_files() } else { policy })
    }

    /// `OS_FS_ALLOW_SENSITIVE=1`: the owner reads their own keys, shell files and tool logins.
    /// MSO's store, `.env*`, `*.pem` and the like stay closed.
    pub fn with_sensitive_files(mut self) -> Self {
        self.credentials = mso_credential_policy::PathPolicy::for_file_api(Path::new(&self.home), true);
        self
    }

    /// `usageDefaultPath`.
    fn usage_default(&self) -> &str {
        self.roots.iter().find(|root| !root.is_empty() && *root != "/").map_or("~", String::as_str)
    }

    /// `path.resolve`: lexical, from Bun's working directory.
    fn absolute(&self, raw: &str) -> String {
        let joined = if raw.starts_with('/') { raw.to_owned() } else { format!("{}/{raw}", self.cwd) };
        let mut parts: Vec<&str> = Vec::new();
        for part in joined.split('/') {
            match part {
                "" | "." => {}
                ".." => {
                    parts.pop();
                }
                name => parts.push(name),
            }
        }
        format!("/{}", parts.join("/"))
    }

    fn denies(&self, path: &str) -> bool {
        self.credentials.denies(Path::new(path))
    }

    /// `resolveReadable`: the real path of a readable entry.
    pub fn resolve(&self, requested: &str) -> Result<String, FileError> {
        let normalized = match requested.strip_prefix("~/") {
            _ if requested.is_empty() || requested == "~" => self.absolute(&self.home),
            Some(rest) => self.absolute(&format!("{}/{rest}", self.home)),
            None => self.absolute(requested),
        };
        if self.denies(&normalized) {
            return Err(CREDENTIAL);
        }
        // The first configured root that contains the path decides, also when a link leaves it.
        let root = self.roots.iter().map(|root| self.absolute(root)).find(|root| under(&normalized, root));
        let root = root.ok_or(OUTSIDE)?;
        let real = real_path(Path::new(&normalized))?;
        let real_root = real_path(Path::new(&root)).unwrap_or(root);
        if !under(&real, &real_root) {
            return Err(OUTSIDE);
        }
        if self.denies(&real) {
            return Err(CREDENTIAL);
        }
        Ok(real)
    }

    /// `descriptorPath`: the same rules for the object that was opened, whatever happened to
    /// its name in between. It compares with the root as configured, not with its target.
    /// Returns the real path.
    #[cfg(target_os = "linux")]
    fn check_open(&self, file: &std::fs::File) -> Result<String, FileError> {
        use std::os::fd::AsRawFd as _;
        let kind = nix::sys::statfs::fstatfs(file).map_err(io::Error::from)?.filesystem_type();
        if VIRTUAL_FILESYSTEMS.contains(&(kind.0 as u32)) {
            return Err(FileError::Refused("Virtual kernel filesystems are blocked"));
        }
        let real = real_path(Path::new(&format!("/proc/self/fd/{}", file.as_raw_fd())))?;
        if self.denies(&real) {
            return Err(CREDENTIAL);
        }
        if self.roots.iter().any(|root| under(&real, &self.absolute(root))) {
            Ok(real)
        } else {
            Err(OUTSIDE)
        }
    }
}

/// `VIRTUAL_FILESYSTEMS` in lib/host/fs-descriptors.ts: proc, sysfs, debugfs, securityfs,
/// tracefs, cgroup, cgroup2, bpf, configfs, devpts, nsfs and efivarfs.
#[cfg(target_os = "linux")]
const VIRTUAL_FILESYSTEMS: [u32; 12] = [
    0x9fa0, 0x6265_6572, 0x6462_6720, 0x7363_6673, 0x7472_6163, 0x0027_e0eb, 0x6367_7270, 0xcafe_4a11,
    0x6265_6570, 0x1cd1, 0x6e73_6673, 0xde5e_81e4,
];

fn under(path: &str, root: &str) -> bool {
    Path::new(path).starts_with(root)
}

/// Bun handles paths as text: a real path that is not UTF-8 becomes one that leads nowhere. It
/// also refuses a long path before looking for its first missing part.
fn real_path(path: &Path) -> Result<String, FileError> {
    const PATH_MAX: usize = 4096;
    const ENAMETOOLONG: i32 = 36;
    if path.as_os_str().len() >= PATH_MAX {
        return Err(io::Error::from_raw_os_error(ENAMETOOLONG).into());
    }
    Ok(path.canonicalize()?.to_string_lossy().into_owned())
}

#[cfg(target_os = "linux")]
const MAX_READ_BYTES: u64 = 5_000_000;

/// `statReadable`: the real path, the opened regular file and its size.
#[cfg(target_os = "linux")]
fn open_file(policy: &FilePolicy, requested: &str) -> Result<(String, std::fs::File, u64), FileError> {
    use std::os::unix::fs::OpenOptionsExt as _;
    let real = policy.resolve(requested)?;
    // Not blocking, so a named pipe cannot hold the connection.
    let flags = nix::fcntl::OFlag::O_NOFOLLOW | nix::fcntl::OFlag::O_NONBLOCK;
    let file = std::fs::OpenOptions::new().read(true).custom_flags(flags.bits()).open(&real)?;
    policy.check_open(&file)?;
    let info = file.metadata()?;
    if !info.is_file() {
        return Err(FileError::Refused(if info.is_dir() { "Is a directory" } else { "Not a regular file" }));
    }
    Ok((real, file, info.len()))
}

/// `readFile`: a regular file of at most 5 MB, as text.
#[cfg(target_os = "linux")]
pub fn read_text(policy: &FilePolicy, requested: &str) -> Result<String, FileError> {
    use std::io::Read as _;
    let (_, file, size) = open_file(policy, requested)?;
    if size > MAX_READ_BYTES {
        return Err(FileError::Refused("File too large to read (max 5 MiB)"));
    }
    let mut bytes = Vec::with_capacity(size as usize + 1);
    // It can grow while it is read.
    file.take(MAX_READ_BYTES + 1).read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_READ_BYTES {
        return Err(FileError::Refused("File too large"));
    }
    Ok(String::from_utf8(bytes).unwrap_or_else(|error| String::from_utf8_lossy(error.as_bytes()).into_owned()))
}

/// `usage`: space on the disk that holds the path.
#[cfg(target_os = "linux")]
pub fn usage(policy: &FilePolicy, requested: &str) -> Result<String, FileError> {
    let real = policy.resolve(requested)?;
    let disk = nix::sys::statfs::statfs(Path::new(&real)).map_err(io::Error::from)?;
    let block = disk.block_size() as u128;
    let total = u128::from(disk.blocks()) * block;
    let used = total.saturating_sub(u128::from(disk.blocks_free()) * block);
    Ok(format!("{{\"used\":{used},\"total\":{total}}}"))
}

#[cfg(not(target_os = "linux"))]
pub fn read_text(_policy: &FilePolicy, _requested: &str) -> Result<String, FileError> {
    Err(FileError::Refused("Secure host filesystem access requires Linux/WSL descriptor support"))
}

#[cfg(not(target_os = "linux"))]
pub fn usage(_policy: &FilePolicy, _requested: &str) -> Result<String, FileError> {
    Err(FileError::Refused("Secure host filesystem access requires Linux/WSL descriptor support"))
}

/// The first value of a query parameter, as `URLSearchParams.get` returns it.
fn param(query: &str, name: &str) -> Option<String> {
    pairs(query).find(|(key, _)| key == name).map(|(_, value)| value)
}

fn pairs(query: &str) -> impl Iterator<Item = (String, String)> + '_ {
    query.split('&').filter(|pair| !pair.is_empty()).map(|pair| {
        let (name, value) = pair.split_once('=').unwrap_or((pair, ""));
        (decode(name), decode(value))
    })
}

fn decode(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let hex = |at: usize| bytes.get(at).and_then(|b| char::from(*b).to_digit(16));
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        match (bytes[at], hex(at + 1), hex(at + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                at += 2;
            }
            (b'+', ..) => out.push(b' '),
            (byte, ..) => out.push(byte),
        }
        at += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// `JSON.stringify` of a string.
pub(crate) fn json_string(text: &str) -> String {
    use std::fmt::Write as _;
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for ch in text.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{8}' => out.push_str("\\b"),
            '\u{c}' => out.push_str("\\f"),
            ch if ch < ' ' => {
                let _ = write!(out, "\\u{:04x}", ch as u32);
            }
            ch => out.push(ch),
        }
    }
    out.push('"');
    out
}

#[cfg(all(test, target_os = "linux"))]
#[path = "fs_files_tests.rs"]
mod tests;
