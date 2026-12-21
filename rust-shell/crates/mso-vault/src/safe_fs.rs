//! Owner-only file access: no symlinks, no group or other bits, owned by this user.

use std::fs::{self, DirBuilder, File, OpenOptions};
use std::io::{Read, Write};
use std::os::unix::fs::{DirBuilderExt, MetadataExt, OpenOptionsExt, PermissionsExt};
use std::path::Path;

use crate::error::{Result, VaultError};

pub const MAX_FILE: u64 = 4 * 1024 * 1024;

fn effective_uid() -> u32 {
    // SAFETY: geteuid has no preconditions and cannot fail.
    unsafe { libc::geteuid() }
}

fn check_owner_only(meta: &fs::Metadata, what: &'static str) -> Result<()> {
    if meta.uid() != effective_uid() || meta.mode() & 0o077 != 0 {
        return Err(VaultError::Unsafe(what));
    }
    Ok(())
}

/// Creates `dir` with mode 0700 if missing and checks it is a real, owner-only directory.
pub fn ensure_private_dir(dir: &Path) -> Result<()> {
    if !dir.exists() {
        DirBuilder::new().recursive(true).mode(0o700).create(dir)?;
    }
    let meta = fs::symlink_metadata(dir)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(VaultError::Unsafe("directory"));
    }
    if meta.mode() & 0o077 != 0 {
        fs::set_permissions(dir, fs::Permissions::from_mode(0o700))?;
    }
    check_owner_only(&fs::symlink_metadata(dir)?, "directory")
}

/// Reads an owner-only regular file without following symlinks. `None` if it is missing.
pub fn read_private(path: &Path) -> Result<Option<Vec<u8>>> {
    let file = match OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW)
        .open(path)
    {
        Ok(file) => file,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(err) if err.raw_os_error() == Some(libc::ELOOP) => {
            return Err(VaultError::Unsafe("file"))
        }
        Err(err) => return Err(err.into()),
    };
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(VaultError::Unsafe("file"));
    }
    check_owner_only(&meta, "file")?;
    if meta.len() > MAX_FILE {
        return Err(VaultError::TooLarge);
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(MAX_FILE + 1).read_to_end(&mut bytes)?;
    Ok(Some(bytes))
}

/// Writes `bytes` atomically: a new 0600 temp file in the same directory, fsync, rename,
/// then fsync of the directory.
pub fn write_private(path: &Path, bytes: &[u8]) -> Result<()> {
    if bytes.len() as u64 > MAX_FILE {
        return Err(VaultError::TooLarge);
    }
    let dir = path.parent().ok_or(VaultError::Unsafe("path"))?;
    ensure_private_dir(dir)?;
    let mut random = [0u8; 8];
    getrandom::fill(&mut random).map_err(|_| VaultError::Unsafe("random source"))?;
    let suffix: String = random.iter().map(|b| format!("{b:02x}")).collect();
    let name = path.file_name().ok_or(VaultError::Unsafe("path"))?;
    let temp = dir.join(format!(".{}.{suffix}.tmp", name.to_string_lossy()));
    let result = (|| -> Result<()> {
        let mut file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(0o600)
            .custom_flags(libc::O_NOFOLLOW)
            .open(&temp)?;
        file.write_all(bytes)?;
        file.sync_all()?;
        fs::rename(&temp, path)?;
        File::open(dir)?.sync_all()?;
        Ok(())
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temp);
    }
    result
}

/// Opens (creating if needed) the 0600 lock file next to `path`.
pub fn open_lock(path: &Path) -> Result<File> {
    let lock = path.with_extension("lock");
    let file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .mode(0o600)
        .custom_flags(libc::O_NOFOLLOW)
        .open(lock)?;
    check_owner_only(&file.metadata()?, "lock file")?;
    Ok(file)
}
