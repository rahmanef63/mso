//! Open relative to pinned directory descriptors. No lookup follows a symlink.
use super::Failure;
use nix::{
    errno::Errno,
    fcntl::{openat, OFlag},
    sys::stat::Mode,
};
use std::{
    fs::{File, OpenOptions},
    io::Read,
    os::unix::fs::OpenOptionsExt,
};

fn flags() -> OFlag {
    OFlag::O_NOFOLLOW | OFlag::O_CLOEXEC | OFlag::O_NONBLOCK
}

pub(super) fn package(id: &str) -> Result<File, Failure> {
    let root = super::super::root().ok_or(Failure::Bun)?;
    let base = OpenOptions::new()
        .read(true)
        .custom_flags((flags() | OFlag::O_DIRECTORY | OFlag::O_PATH).bits())
        .open(root)
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound | std::io::ErrorKind::PermissionDenied => Failure::Package,
            _ => Failure::Bun,
        })?;
    directory(&base, id).map_err(|e| match e {
        Failure::Missing => Failure::Package,
        _ => e,
    })
}

fn directory(base: &File, name: &str) -> Result<File, Failure> {
    openat(
        base,
        name,
        flags() | OFlag::O_DIRECTORY | OFlag::O_PATH,
        Mode::empty(),
    )
    .map(File::from)
    .map_err(|e| match e {
        Errno::ENOENT => Failure::Missing,
        _ => Failure::Bun,
    })
}

pub(super) fn dist(base: &File, entry: &str) -> Result<File, Failure> {
    let dir = directory(base, "dist").map_err(missing_entry)?;
    let (parent, name) = parent(&dir, entry).map_err(missing_entry)?;
    let file = File::from(
        openat(&parent, name, flags() | OFlag::O_PATH, Mode::empty())
            .map_err(|_| Failure::Package)?,
    );
    if file.metadata().map_err(|_| Failure::Package)?.is_symlink() {
        return Err(Failure::Bun);
    }
    if entry.starts_with("..") {
        return Err(Failure::Package);
    }
    Ok(dir)
}

fn missing_entry(e: Failure) -> Failure {
    if matches!(e, Failure::Bun) {
        e
    } else {
        Failure::Package
    }
}

fn parent<'a>(base: &File, path: &'a str) -> Result<(File, &'a str), Failure> {
    let mut dir = base.try_clone().map_err(|_| Failure::Bun)?;
    let mut parts = path.split('/');
    let name = parts.next_back().ok_or(Failure::Invalid)?;
    for part in parts {
        dir = directory(&dir, part)?;
    }
    Ok((dir, name))
}

pub(super) fn read(base: &File, path: &str, limit: u64) -> Result<Vec<u8>, Failure> {
    let (dir, name) = parent(base, path)?;
    let fd = openat(&dir, name, flags() | OFlag::O_RDONLY, Mode::empty()).map_err(|e| match e {
        Errno::ENOENT | Errno::ENOTDIR => Failure::Missing,
        Errno::ELOOP => Failure::Outside,
        _ => Failure::Unreadable,
    })?;
    let file = File::from(fd);
    let meta = file.metadata().map_err(|_| Failure::Invalid)?;
    if !meta.is_file() || meta.len() > limit {
        return Err(Failure::Large);
    }
    let mut bytes = Vec::new();
    file.take(meta.len())
        .read_to_end(&mut bytes)
        .map_err(|_| Failure::Invalid)?;
    if path.starts_with("..") {
        return Err(Failure::Outside);
    }
    Ok(bytes)
}
