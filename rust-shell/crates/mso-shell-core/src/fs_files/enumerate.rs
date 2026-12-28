//! `GET /api/v1/fs/list` and `GET /api/v1/fs/search`: `listDir` and `searchFs` in
//! `lib/host/fs-enumeration.ts`, with the same budgets.

use std::ffi::OsStr;
use std::fs::{self, File, OpenOptions, ReadDir};
use std::io;
use std::os::fd::AsRawFd as _;
use std::os::unix::fs::{MetadataExt as _, OpenOptionsExt as _};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use icu_collator::{options::CollatorOptions, Collator};

use super::{json_string, under, FileError, FilePolicy};

const MAX_SCANS: usize = 2;
const MAX_ENTRIES: usize = 10_000;
const MAX_LISTED: usize = 1000;
const MAX_BYTES: usize = 256 * 1024;
const TIME: Duration = Duration::from_secs(5);
const TOO_LATE: FileError = FileError::Limit(408, "Filesystem enumeration deadline exceeded");

static SCANS: AtomicUsize = AtomicUsize::new(0);

pub(super) struct Scan;

impl Scan {
    pub(super) fn start() -> Result<Self, FileError> {
        let active = SCANS.fetch_add(1, Ordering::AcqRel);
        let scan = Self; // Counted from here on, and given back below when it is one too many.
        if active < MAX_SCANS { Ok(scan) } else { Err(FileError::Limit(429, "Filesystem enumeration busy")) }
    }
}

impl Drop for Scan {
    fn drop(&mut self) {
        SCANS.fetch_sub(1, Ordering::AcqRel);
    }
}

struct Budget {
    deadline: Instant,
    entries: usize,
    bytes: usize,
}

impl Budget {
    fn charge(&mut self, bytes: usize) -> Result<(), FileError> {
        if Instant::now() > self.deadline {
            return Err(TOO_LATE);
        }
        self.entries += 1;
        self.bytes += bytes;
        if self.entries > MAX_ENTRIES || self.bytes > MAX_BYTES {
            return Err(FileError::Limit(413, "Filesystem enumeration budget exceeded; choose a narrower directory"));
        }
        Ok(())
    }
}

/// At most two scans at a time. A disk that hangs holds its scan but not the request.
fn bounded(
    run: impl FnOnce(&mut Budget) -> Result<String, FileError> + Send + 'static,
) -> Result<String, FileError> {
    let scan = Scan::start()?;
    let (done, answer) = mpsc::channel();
    let mut budget = Budget { deadline: Instant::now() + TIME, entries: 0, bytes: 0 };
    thread::Builder::new().name("fs-scan".into()).spawn(move || {
        let result = run(&mut budget).and_then(|body| {
            if body.len() > MAX_BYTES {
                return Err(FileError::Limit(413, "Filesystem response budget exceeded"));
            }
            Ok(body)
        });
        drop(scan);
        let _ = done.send(result);
    })?;
    answer.recv_timeout(TIME).unwrap_or_else(|error| match error {
        RecvTimeoutError::Timeout => Err(TOO_LATE),
        RecvTimeoutError::Disconnected => Err(io::Error::other("the scan stopped").into()),
    })
}

/// `pinDirectory`: a directory that was checked after it was opened, and its real path.
struct Directory {
    handle: File,
    real: String,
}

impl Directory {
    fn open(policy: &FilePolicy, resolved: &str) -> Result<Self, FileError> {
        let flags = nix::fcntl::OFlag::O_DIRECTORY | nix::fcntl::OFlag::O_NOFOLLOW;
        let handle = OpenOptions::new().read(true).custom_flags(flags.bits()).open(resolved)?;
        let real = policy.check_open(&handle)?;
        Ok(Self { handle, real })
    }

    fn entries(&self) -> io::Result<ReadDir> {
        fs::read_dir(format!("/proc/self/fd/{}", self.handle.as_raw_fd()))
    }

    fn child(&self, name: &str) -> String {
        join(&self.real, name)
    }
}

fn join(directory: &str, name: &str) -> String {
    if directory == "/" { format!("/{name}") } else { format!("{directory}/{name}") }
}

/// Bun reads names as text. One that is not UTF-8 is listed but cannot be opened.
fn text(name: &OsStr) -> String {
    name.to_string_lossy().into_owned()
}

fn basename(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or_default()
}

pub(super) fn list(policy: FilePolicy, requested: String) -> Result<String, FileError> {
    bounded(move |budget| list_now(&policy, &requested, budget))
}

struct Entry {
    name: String,
    directory: bool,
    json: String,
}

fn list_now(policy: &FilePolicy, requested: &str, budget: &mut Budget) -> Result<String, FileError> {
    budget.charge(0)?;
    let home = policy.absolute(&policy.home);
    let at_home = requested.is_empty() || requested == "~";
    let start = if at_home && !policy.roots.iter().any(|root| under(&home, &policy.absolute(root))) {
        policy.roots[0].as_str()
    } else {
        requested
    };
    let held = Directory::open(policy, &policy.resolve(start)?)?;
    let mut pending = Vec::new();
    for entry in held.entries()? {
        let entry = entry?;
        budget.charge(0)?;
        let name = text(&entry.file_name());
        if policy.denies(&held.child(&name)) {
            continue;
        }
        if pending.len() >= MAX_LISTED {
            return Err(FileError::Limit(413, "Directory exceeds 1000 entries; choose a narrower directory"));
        }
        let directory = entry.file_type().is_ok_and(|kind| kind.is_dir() || kind.is_symlink());
        pending.push((name, directory));
    }
    let mut entries = Vec::with_capacity(pending.len());
    for (name, mut directory) in pending {
        let path = held.child(&name);
        let info = fs::symlink_metadata(&path).ok();
        if info.as_ref().is_some_and(|info| info.is_symlink()) {
            directory = opens_as_directory(policy, &path);
        }
        let mut json = format!(
            r#"{{"name":{},"kind":"{}","size":{}"#,
            json_string(&name),
            if directory { "dir" } else { "file" },
            info.as_ref().map_or(0, |info| info.len()),
        );
        if let Some((_, extension)) = name.rsplit_once('.') {
            json += &format!(r#","ext":{}"#, json_string(extension));
        }
        if let Some(info) = info {
            json += &format!(r#","mtime":{}"#, milliseconds(info.mtime(), info.mtime_nsec()));
        }
        json.push('}');
        budget.charge(json.len())?;
        entries.push(Entry { name, directory, json });
    }
    // `localeCompare`. Bun grants a listing only where its locale sorts by these root rules.
    let collator = Collator::try_new(Default::default(), CollatorOptions::default()).map_err(io::Error::other)?;
    entries.sort_by(|a, b| b.directory.cmp(&a.directory).then_with(|| collator.compare(&a.name, &b.name)));
    let parent = match held.real.rsplit_once('/') {
        Some((_, "")) | None => None,
        Some((parent, _)) => policy.resolve(if parent.is_empty() { "/" } else { parent }).ok(),
    };
    Ok(format!(
        r#"{{"path":{},"entries":[{}],"roots":[{}],"parent":{}}}"#,
        json_string(&held.real),
        entries.iter().map(|entry| entry.json.as_str()).collect::<Vec<_>>().join(","),
        shortcuts(policy, &home).join(","),
        parent.map_or("null".into(), |parent| json_string(&parent)),
    ))
}

/// `mtimeMs`, printed as JavaScript prints a number.
pub(super) fn milliseconds(seconds: i64, nanoseconds: i64) -> String {
    let time = seconds as f64 * 1000.0 + nanoseconds as f64 / 1_000_000.0;
    let shortest = time.to_string();
    // Where two shortest forms are equally close (…211.7812 and …211.7813 for …211.78125),
    // JavaScript takes the even one. So does rounding to that many decimals.
    let decimals = shortest.split_once('.').map_or(0, |(_, decimals)| decimals.len());
    let even = format!("{time:.decimals$}");
    if even.parse() == Ok(time) { even } else { shortest }
}

/// A link opens as its target. One that is broken or leaves the read roots keeps the generic
/// folder kind, so the listing says nothing about what lies outside.
fn opens_as_directory(policy: &FilePolicy, link: &str) -> bool {
    policy.resolve(link).ok().and_then(|target| fs::metadata(target).ok()).is_none_or(|info| info.is_dir())
}

/// `resolveRoots`: the places in the sidebar.
fn shortcuts(policy: &FilePolicy, home: &str) -> Vec<String> {
    let projects = join(home, "projects");
    let shortcut = |label: &str, path: &str| format!(r#"{{"label":{},"path":{}}}"#, json_string(label), json_string(path));
    let readable = |path: &str| policy.roots.iter().any(|root| under(path, &policy.absolute(root)));
    let mut all = Vec::new();
    for (label, path) in [("Home", home), ("Projects", projects.as_str())] {
        if readable(path) {
            all.push(shortcut(label, path));
        }
    }
    for root in policy.roots.iter().filter(|root| *root != home && **root != projects) {
        let label = match basename(root) {
            _ if root == "/" => "Filesystem",
            "" => root,
            name => name,
        };
        all.push(shortcut(label, root));
    }
    all
}

const MAX_HITS: usize = 30;
const MAX_DEPTH: usize = 6;
pub(super) const SKIPPED: [&str; 9] =
    ["node_modules", ".git", ".next", "dist", "build", ".cache", "vendor", ".pnpm-store", ".turbo"];
/// `PROJECT_ALIASES` in lib/host/project-aliases.ts. A test keeps them equal.
pub(super) const ALIASES: [(&str, &str); 4] =
    [("os-vps", "mso"), ("manef shell os", "mso"), ("manef-shell-os", "mso"), ("mso vps", "mso")];

/// `String.prototype.trim`, which differs from Rust's in two characters.
fn trim(text: &str) -> &str {
    text.trim_matches(|ch: char| ch == '\u{feff}' || ch != '\u{85}' && ch.is_whitespace())
}

/// `normalizeProjectKey`.
fn alias_key(text: &str) -> String {
    text.to_lowercase().chars().filter(|ch| ch.is_ascii_lowercase() || ch.is_ascii_digit()).collect()
}

pub(super) fn search(policy: FilePolicy, query: String, root: Option<String>) -> Result<String, FileError> {
    let wanted = trim(&query).to_lowercase();
    if wanted.is_empty() {
        return Ok("[]".into());
    }
    bounded(move |budget| {
        let root = policy.resolve(root.as_deref().unwrap_or("~/projects"))?;
        let key = alias_key(&query);
        if let Some((_, alias)) = ALIASES.iter().find(|(name, _)| alias_key(name) == key) {
            budget.charge(0)?;
            let target = policy.resolve(&join(&root, alias)).ok();
            if let Some(path) = target.filter(|path| fs::metadata(path).is_ok_and(|info| info.is_dir())) {
                return Ok(format!("[{}]", hit(alias, &path)));
            }
        }
        let mut walk = Walk { policy: &policy, budget, wanted, hits: Vec::new() };
        walk.enter(&root, 0)?;
        Ok(format!("[{}]", walk.hits.join(",")))
    })
}

fn hit(name: &str, path: &str) -> String {
    format!(r#"{{"name":{},"path":{},"kind":"dir"}}"#, json_string(name), json_string(path))
}

struct Walk<'a> {
    policy: &'a FilePolicy,
    budget: &'a mut Budget,
    wanted: String,
    hits: Vec<String>,
}

impl Walk<'_> {
    fn enter(&mut self, directory: &str, depth: usize) -> Result<(), FileError> {
        if self.hits.len() >= MAX_HITS || depth > MAX_DEPTH {
            return Ok(());
        }
        self.budget.charge(0)?;
        let held = self.policy.resolve(directory).and_then(|path| Directory::open(self.policy, &path));
        let Ok(held) = held else { return Ok(()) };
        let Ok(entries) = held.entries() else { return Ok(()) };
        for entry in entries {
            let entry = entry?;
            self.budget.charge(0)?;
            if self.hits.len() >= MAX_HITS {
                return Ok(());
            }
            let name = text(&entry.file_name());
            let path = held.child(&name);
            if !entry.file_type().is_ok_and(|kind| kind.is_dir()) || self.policy.denies(&path) {
                continue;
            }
            if name.to_lowercase().contains(&self.wanted) {
                let hit = hit(&name, &path);
                self.budget.charge(hit.len())?;
                self.hits.push(hit);
            }
            if !SKIPPED.contains(&name.as_str()) && !name.starts_with('.') {
                self.enter(&path, depth + 1)?;
            }
        }
        Ok(())
    }
}
