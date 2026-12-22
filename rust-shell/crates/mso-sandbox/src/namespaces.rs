//! New user, mount, PID and IPC namespaces, and the masks over credential paths.
//!
//! Runs while the launcher is still single-threaded. The calling user keeps its uid
//! inside the namespace (no root mapping) and `privileges` drops every capability before
//! `execve`, so the command cannot undo the mounts. Mounts copied into any namespace the command
//! creates later are locked by the kernel, so they cannot be lifted there either.

use std::ffi::OsString;
use std::fs;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};

use mso_credential_policy::{sanitize_rc, Mask, MaskEntry};
use nix::mount::{mount, umount2, MntFlags, MsFlags};
use nix::sched::{unshare, CloneFlags};
use nix::unistd::{getgid, getuid, mkdtemp};

/// Enters the namespaces. On error nothing has changed for the caller except possibly
/// an unused user namespace, so the caller can still refuse cleanly.
pub fn enter() -> Result<(), String> {
    let uid = getuid();
    let gid = getgid();
    unshare(
        CloneFlags::CLONE_NEWUSER
            | CloneFlags::CLONE_NEWNS
            | CloneFlags::CLONE_NEWPID
            | CloneFlags::CLONE_NEWIPC,
    )
    .map_err(|e| format!("unshare: {e}"))?;
    fs::write("/proc/self/setgroups", "deny").map_err(|e| format!("setgroups: {e}"))?;
    fs::write("/proc/self/uid_map", format!("{uid} {uid} 1"))
        .map_err(|e| format!("uid_map: {e}"))?;
    fs::write("/proc/self/gid_map", format!("{gid} {gid} 1"))
        .map_err(|e| format!("gid_map: {e}"))?;
    mount(
        None::<&str>,
        "/",
        None::<&str>,
        MsFlags::MS_REC | MsFlags::MS_PRIVATE,
        None::<&str>,
    )
    .map_err(|e| format!("make mounts private: {e}"))?;
    Ok(())
}

/// A private tmpfs holding the replacement files. The kernel only bind-mounts sources
/// from the caller's own mount namespace, so a memfd cannot be used directly. The staging
/// directory is detached once the binds are in place; the binds keep the files alive.
pub(crate) struct Staging {
    dir: PathBuf,
    next: usize,
}

impl Staging {
    fn new() -> Result<Self, String> {
        let dir = mkdtemp("/tmp/mso-sandbox-XXXXXX").map_err(|e| format!("staging dir: {e}"))?;
        mount(
            Some("tmpfs"),
            &dir,
            Some("tmpfs"),
            MsFlags::MS_NOSUID | MsFlags::MS_NODEV | MsFlags::MS_NOEXEC,
            Some("size=8m,mode=0700"),
        )
        .map_err(|e| format!("staging tmpfs: {e}"))?;
        Ok(Self { dir, next: 0 })
    }

    pub(crate) fn file(&mut self, contents: &[u8], mode: u32) -> Result<PathBuf, String> {
        self.next += 1;
        let path = self.dir.join(self.next.to_string());
        fs::write(&path, contents).map_err(|e| format!("staging write: {e}"))?;
        fs::set_permissions(&path, fs::Permissions::from_mode(mode))
            .map_err(|e| format!("staging chmod: {e}"))?;
        Ok(path)
    }

    /// A directory of 0644 files owned by the caller, for bind-mounting over a directory.
    pub(crate) fn dir(&mut self, files: &[(OsString, Vec<u8>)]) -> Result<PathBuf, String> {
        self.next += 1;
        let dir = self.dir.join(self.next.to_string());
        fs::create_dir(&dir).map_err(|e| format!("staging mkdir: {e}"))?;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("staging chmod: {e}"))?;
        for (name, contents) in files {
            let path = dir.join(name);
            fs::write(&path, contents).map_err(|e| format!("staging write: {e}"))?;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o644))
                .map_err(|e| format!("staging chmod: {e}"))?;
        }
        Ok(dir)
    }

    fn finish(self) {
        let _ = umount2(&self.dir, MntFlags::MNT_DETACH);
        let _ = fs::remove_dir(&self.dir);
    }
}

pub(crate) fn bind_file(source: &Path, target: &Path) -> Result<(), String> {
    mount(
        Some(source),
        target,
        None::<&str>,
        MsFlags::MS_BIND,
        None::<&str>,
    )
    .map_err(|e| format!("bind over {}: {e}", target.display()))?;
    // Read-only so the masked file cannot be written through. Best effort: the content is
    // empty or sanitized either way.
    let _ = mount(
        None::<&str>,
        target,
        None::<&str>,
        MsFlags::MS_BIND | MsFlags::MS_REMOUNT | MsFlags::MS_RDONLY,
        None::<&str>,
    );
    Ok(())
}

/// What `apply` did, for the launcher's own log line (paths only).
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Applied {
    pub hidden: usize,
    pub sanitized: usize,
    pub missing: usize,
    /// Root-owned SSH config files replaced by user-owned copies (see `ssh_compat`).
    pub ssh_compat: usize,
}

/// Covers every existing path in `masks`. Any failure on an existing path is an error:
/// the caller must not run the command half-masked.
pub fn apply(masks: &[MaskEntry]) -> Result<Applied, String> {
    let mut applied = Applied::default();
    let mut staging: Option<Staging> = None;
    let mut result = apply_each(masks, &mut applied, &mut staging);
    if result.is_ok() {
        let stage = match staging.take() {
            Some(stage) => Ok(stage),
            None => Staging::new(),
        };
        result = stage.map(|stage| {
            let stage = staging.insert(stage);
            match crate::ssh_compat::apply(stage) {
                Ok(count) => applied.ssh_compat = count,
                // Not a credential leak, only a broken `git` over SSH: warn and go on.
                Err(msg) => eprintln!("mso-sandbox: ssh config copy skipped: {msg}"),
            }
        });
    }
    if let Some(staging) = staging {
        staging.finish();
    }
    result.map(|()| applied)
}

fn apply_each(
    masks: &[MaskEntry],
    applied: &mut Applied,
    staging: &mut Option<Staging>,
) -> Result<(), String> {
    for entry in masks {
        let real = match fs::canonicalize(&entry.path) {
            Ok(real) => real,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
                applied.missing += 1;
                continue;
            }
            Err(error) => return Err(format!("resolve {}: {error}", entry.path.display())),
        };
        let meta = fs::metadata(&real).map_err(|e| format!("stat {}: {e}", real.display()))?;
        match (entry.mask, meta.is_dir()) {
            (_, true) => {
                mount(
                    Some("tmpfs"),
                    &real,
                    Some("tmpfs"),
                    MsFlags::MS_NOSUID
                        | MsFlags::MS_NODEV
                        | MsFlags::MS_NOEXEC
                        | MsFlags::MS_RDONLY,
                    Some("size=4k,mode=000"),
                )
                .map_err(|e| format!("hide {}: {e}", real.display()))?;
                applied.hidden += 1;
            }
            (Mask::Hide, false) => {
                let stage = match staging {
                    Some(stage) => stage,
                    None => staging.insert(Staging::new()?),
                };
                bind_file(&stage.file(b"", 0o000)?, &real)?;
                applied.hidden += 1;
            }
            (Mask::Sanitize, false) => {
                let original =
                    fs::read(&real).map_err(|e| format!("read {}: {e}", real.display()))?;
                let (clean, _) = sanitize_rc(&String::from_utf8_lossy(&original));
                let stage = match staging {
                    Some(stage) => stage,
                    None => staging.insert(Staging::new()?),
                };
                bind_file(&stage.file(clean.as_bytes(), 0o444)?, &real)?;
                applied.sanitized += 1;
            }
        }
    }
    Ok(())
}

/// Mounts a `/proc` that shows only this PID namespace, so the MSO server's
/// `/proc/<pid>/environ` and open files are out of sight. Call as PID 1 of the namespace.
pub fn mount_private_proc() -> Result<(), String> {
    mount(
        Some("proc"),
        "/proc",
        Some("proc"),
        MsFlags::MS_NOSUID | MsFlags::MS_NODEV | MsFlags::MS_NOEXEC,
        None::<&str>,
    )
    .map_err(|e| format!("mount /proc: {e}"))
}
