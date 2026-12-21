//! Root-owned SSH config inside the user namespace.
//!
//! Only the caller's uid is mapped in the namespace, so files owned by root appear owned
//! by the overflow uid. OpenSSH refuses a config file that is not owned by root or the
//! user ("Bad owner or permissions"), which breaks `git` over SSH, the path the owner
//! chose to keep (2026-12-21). These system config files hold no secrets; they are
//! copied into files owned by the user and bound read-only over the originals.

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::Path;

use nix::mount::{mount, MsFlags};
use nix::unistd::getuid;

use crate::namespaces::{bind_file, Staging};

const SSH_CONFIG: &str = "/etc/ssh/ssh_config";
const SSH_CONFIG_DIR: &str = "/etc/ssh/ssh_config.d";

fn not_ours(meta: &fs::Metadata) -> bool {
    meta.uid() != getuid().as_raw()
}

/// Returns how many files were replaced.
pub fn apply(staging: &mut Staging) -> Result<usize, String> {
    let mut count = 0;
    if let Ok(meta) = fs::metadata(SSH_CONFIG) {
        if meta.is_file() && not_ours(&meta) {
            let contents = fs::read(SSH_CONFIG).map_err(|e| format!("read {SSH_CONFIG}: {e}"))?;
            bind_file(&staging.file(&contents, 0o644)?, Path::new(SSH_CONFIG))?;
            count += 1;
        }
    }
    if let Ok(meta) = fs::metadata(SSH_CONFIG_DIR) {
        if meta.is_dir() && not_ours(&meta) {
            let mut files = Vec::new();
            let entries =
                fs::read_dir(SSH_CONFIG_DIR).map_err(|e| format!("read {SSH_CONFIG_DIR}: {e}"))?;
            for entry in entries.flatten() {
                let path = entry.path();
                if path.is_file() {
                    let contents =
                        fs::read(&path).map_err(|e| format!("read {}: {e}", path.display()))?;
                    files.push((entry.file_name(), contents));
                }
            }
            let copy = staging.dir(&files)?;
            mount(
                Some(&copy),
                SSH_CONFIG_DIR,
                None::<&str>,
                MsFlags::MS_BIND,
                None::<&str>,
            )
            .map_err(|e| format!("bind over {SSH_CONFIG_DIR}: {e}"))?;
            let _ = mount(
                None::<&str>,
                SSH_CONFIG_DIR,
                None::<&str>,
                MsFlags::MS_BIND | MsFlags::MS_REMOUNT | MsFlags::MS_RDONLY,
                None::<&str>,
            );
            count += files.len();
        }
    }
    Ok(count)
}
