//! Only the default private files qualify. Nonstandard paths and policy decisions
//! stay with the original Bun readers. Never create a directory or follow a link.
use super::History;
use nix::{
    errno::Errno,
    fcntl::{openat, OFlag},
    sys::stat::Mode,
    unistd::Uid,
};
use std::{
    env,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    os::unix::{fs::MetadataExt, io::AsRawFd},
    path::{Component, Path},
};

pub(super) fn read(kind: History) -> Option<String> {
    let key = match kind {
        History::Audit => "OS_AUDIT_LOG",
        History::Activity => "OS_MCP_ACTIVITY_LOG",
    };
    let home = env::var("HOME").ok()?;
    if env::var_os(key).is_some()
        || env::var_os("MSO_HOME")
            .is_some_and(|root| Path::new(&root) != Path::new(&home).join(".mso"))
    {
        return None;
    }
    read_at(Path::new(&home), kind)
}

pub(super) fn read_at(home: &Path, kind: History) -> Option<String> {
    let parent = home.join(".mso");
    if !home.is_absolute() || parent.components().count() > 129 {
        return None;
    }
    let flags = OFlag::O_RDONLY | OFlag::O_CLOEXEC | OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK;
    let mut dir = File::open("/").ok()?;
    for part in parent.components().skip(1) {
        let Component::Normal(name) = part else {
            return None;
        };
        dir = File::from(openat(&dir, name, flags | OFlag::O_DIRECTORY, Mode::empty()).ok()?);
    }
    let meta = dir.metadata().ok()?;
    let uid = Uid::current().as_raw();
    if meta.uid() != uid
        || meta.mode() & 0o022 != 0
        || fs::read_link(format!("/proc/self/fd/{}", dir.as_raw_fd())).ok()? != parent
    {
        return None;
    }
    let (name, cap) = match kind {
        History::Audit => ("audit.log", 256 * 1024),
        History::Activity => ("mcp-activity.log", 4 * 1024 * 1024),
    };
    let mut file = match openat(&dir, name, flags, Mode::empty()) {
        Ok(fd) => File::from(fd),
        Err(Errno::ENOENT) => return Some(String::new()),
        Err(_) => return None,
    };
    let meta = file.metadata().ok()?;
    if !meta.is_file() || meta.nlink() != 1 || meta.uid() != uid || meta.mode() & 0o077 != 0 {
        return None;
    }
    let offset = meta.len().saturating_sub(cap);
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut bytes = Vec::new();
    file.take(meta.len() - offset)
        .read_to_end(&mut bytes)
        .ok()?;
    let start = if offset == 0 {
        0
    } else {
        bytes
            .iter()
            .position(|b| *b == b'\n')
            .map_or(bytes.len(), |i| i + 1)
    };
    String::from_utf8(bytes.split_off(start)).ok()
}
