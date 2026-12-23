//! Synthetic `~/.mso` test home for recordings and port tests.
//!
//! Every value is fake. Never copy files from a real `~/.mso` into the fixture: it
//! holds integration keys, session secrets and device records. Add a new file to the
//! fixture only with placeholder values that cannot work anywhere.

use std::fs;
use std::io;
use std::path::Path;

/// Relative path and contents of each fixture file, under the `.mso` directory.
pub const FILES: &[(&str, &str)] = &[
    (
        "auth-devices.json",
        include_str!("../../../fixtures/mso-home/auth-devices.json"),
    ),
    (
        "private/infra-providers.json",
        include_str!("../../../fixtures/mso-home/private/infra-providers.json"),
    ),
];

/// Create `<home>/.mso` with the fixture files, using the owner-only modes the Bun
/// stores require (0700 directories, 0600 files on Unix).
///
/// `home` must not exist yet or be empty, so a real home directory is never touched.
pub fn materialize(home: &Path) -> io::Result<()> {
    if home.exists() && fs::read_dir(home)?.next().is_some() {
        return Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            format!("refusing to write into non-empty {}", home.display()),
        ));
    }
    let root = home.join(".mso");
    for (relative, contents) in FILES {
        let path = root.join(relative);
        let parent = path.parent().unwrap_or(&root);
        fs::create_dir_all(parent)?;
        restrict(&root, 0o700)?;
        restrict(parent, 0o700)?;
        fs::write(&path, contents)?;
        restrict(&path, 0o600)?;
    }
    Ok(())
}

#[cfg(unix)]
fn restrict(path: &Path, mode: u32) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(mode))
}

#[cfg(not(unix))]
fn restrict(_path: &Path, _mode: u32) -> io::Result<()> {
    Ok(())
}
