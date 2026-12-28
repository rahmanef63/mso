//! Credential locations on the host: the FS API deny rule and the sandbox masks.

use std::io;
use std::path::{Path, PathBuf};

use crate::Profile;

/// High-value credential material in `$HOME` (lib/host/path-credentials.ts SENSITIVE_HOME).
pub const SENSITIVE_HOME: &[&str] = &[
    ".ssh",
    ".gnupg",
    ".secrets",
    ".npmrc",
    "vault",
    ".bash_history",
    ".zsh_history",
    ".python_history",
    ".mysql_history",
    ".aws",
    ".config/gcloud",
    ".kube",
    ".docker",
    ".config/rclone",
    ".terraform.d",
    ".terraformrc",
    ".pypirc",
    ".config/pypoetry",
    ".config/doctl",
    ".azure",
    ".mozilla",
    ".config/google-chrome",
    ".config/chromium",
    ".config/BraveSoftware",
    ".config/microsoft-edge",
    ".cache/camoufox",
    ".git-credentials",
    ".netrc",
    ".config/git/credentials",
    ".claude",
    ".claude.json",
    ".config/gh",
    ".config/anthropic",
    ".local/share/keyrings",
    ".config/claude",
    ".config/GitHub",
    ".codex",
    ".gemini",
    ".copilot",
    ".mcp-auth",
    ".convex",
    ".openclaw/credentials",
    ".openclaw/identity",
    ".local/share/camoufox",
    ".local/state/camoufox",
    ".vnc",
    ".pgpass",
    ".config/op",
    ".config/lpass",
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_aliases",
    ".profile",
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".zlogin",
    ".kshrc",
    ".config/fish/config.fish",
    ".config/fish/conf.d",
    "id_rsa",
    "id_ed25519",
    "id_ecdsa",
    "id_dsa",
];

/// Owner tool credentials outside SENSITIVE_HOME that agents must not read (design 4.1).
pub const AGENT_EXTRA_HIDDEN: &[&str] = &["openbot-credentials", ".cloudflared"];

/// Readable inside the agent sandbox by the owner's decision of 2026-12-21 (design 4.3).
/// The FS API still denies them.
pub const AGENT_READABLE: &[&str] = &[".ssh"];

/// Shell start-up files: rewritten without secret exports instead of hidden, so login
/// shells keep working.
pub const SHELL_RC_FILES: &[&str] = &[
    ".bashrc",
    ".bash_profile",
    ".bash_login",
    ".bash_aliases",
    ".profile",
    ".zshrc",
    ".zprofile",
    ".zshenv",
    ".zlogin",
    ".kshrc",
    ".config/fish/config.fish",
];

const PRIVATE_KEY_BASENAMES: &[&str] = &["id_rsa", "id_ed25519", "id_ecdsa", "id_dsa"];
const DOTFILE_CREDENTIALS: &[&str] = &[".mcp.json", ".npmrc", ".pypirc", ".netrc"];

/// Where MSO and its owner keep things on this host.
#[derive(Clone, Debug)]
pub struct HostLayout {
    pub home: PathBuf,
    /// The MSO checkout that holds `.env.local`.
    pub app_dir: PathBuf,
    /// MSO's state directory, `~/.mso` unless relocated.
    pub mso_home: PathBuf,
    /// Relocated stores (`OS_AGENT_PROFILES_DIR`, `OS_INFRA_STORE` snapshots, the vault).
    pub extra_stores: Vec<PathBuf>,
}

impl HostLayout {
    pub fn new(home: impl Into<PathBuf>, app_dir: impl Into<PathBuf>) -> Self {
        let home = home.into();
        Self {
            mso_home: home.join(".mso"),
            home,
            app_dir: app_dir.into(),
            extra_stores: Vec::new(),
        }
    }

    fn mso_stores(&self) -> Vec<PathBuf> {
        let mut stores = vec![self.mso_home.clone()];
        stores.extend(self.extra_stores.iter().cloned());
        stores
    }
}

/// How the sandbox covers a path.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mask {
    /// Directory: empty read-only tmpfs. File: an unreadable empty file.
    Hide,
    /// Shell start-up file: replaced by a copy without secret exports.
    Sanitize,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct MaskEntry {
    pub path: PathBuf,
    pub mask: Mask,
}

fn is_env_file(name: &std::ffi::OsStr) -> bool {
    name.as_encoded_bytes().starts_with(b".env") && name != ".env.example"
}

/// The paths a sandboxed child must not read, parents first. Paths that do not exist
/// are kept; the sandbox skips them. `.env*` files in the app directory are listed by
/// reading that directory. An incomplete listing cannot establish a safe mask set.
pub fn sandbox_masks(profile: Profile, layout: &HostLayout) -> io::Result<Vec<MaskEntry>> {
    let mut entries: Vec<MaskEntry> = Vec::new();
    let mut push = |path: PathBuf, mask: Mask| {
        if !entries.iter().any(|e| e.path == path) {
            entries.push(MaskEntry { path, mask });
        }
    };
    for store in layout.mso_stores() {
        push(store, Mask::Hide);
    }
    let mut env_files = Vec::new();
    for entry in std::fs::read_dir(&layout.app_dir)? {
        let entry = entry?;
        if is_env_file(&entry.file_name()) {
            env_files.push(entry.path());
        }
    }
    env_files.sort();
    for path in env_files {
        push(path, Mask::Hide);
    }
    if profile == Profile::Agent {
        for name in SENSITIVE_HOME.iter().chain(AGENT_EXTRA_HIDDEN) {
            if AGENT_READABLE.contains(name) {
                continue;
            }
            let mask = if SHELL_RC_FILES.contains(name) {
                Mask::Sanitize
            } else {
                Mask::Hide
            };
            push(layout.home.join(name), mask);
        }
    }
    entries.sort_by_key(|e| e.path.components().count());
    Ok(entries)
}

/// The FS API deny rule for one host, resolved once so a directory walk can test every
/// entry without touching the disk again.
#[derive(Clone, Debug)]
pub struct PathPolicy {
    roots: Vec<PathBuf>,
    /// A protected location exists but could not be resolved, so nothing is known to be safe.
    unresolved: bool,
    allow_sensitive: bool,
}

impl PathPolicy {
    /// `allow_sensitive` mirrors `OS_FS_ALLOW_SENSITIVE=1`; MSO's own stores, `.env*` and
    /// `*.pem` stay denied.
    pub fn new(layout: &HostLayout, allow_sensitive: bool) -> Self {
        let mut lexical = layout.mso_stores();
        if !allow_sensitive {
            let names = SENSITIVE_HOME.iter().chain(AGENT_EXTRA_HIDDEN);
            lexical.extend(names.map(|name| layout.home.join(name)));
        }
        let mut policy = Self {
            roots: Vec::with_capacity(lexical.len()),
            unresolved: false,
            allow_sensitive,
        };
        for root in lexical {
            // A store may be a symlink. Keep the lexical path too, as in
            // resolveCanonicalRoots.
            match root.canonicalize() {
                Ok(target) if target != root => policy.roots.push(target),
                Ok(_) => {}
                Err(error) => policy.unresolved |= error.kind() != io::ErrorKind::NotFound,
            }
            policy.roots.push(root);
        }
        policy
    }

    /// The rule of the installed file API, `isCredentialPath`. It leaves out
    /// `AGENT_EXTRA_HIDDEN`, and a protected location that cannot be resolved keeps its own
    /// path only, as `resolveCanonicalRoots` does. `allow_sensitive` as in [`PathPolicy::new`].
    pub fn for_file_api(home: &Path, allow_sensitive: bool) -> Self {
        let sensitive = if allow_sensitive { &[] } else { SENSITIVE_HOME };
        let mut roots = Vec::with_capacity(sensitive.len() + 1);
        for root in [".mso"].iter().chain(sensitive).map(|name| home.join(name)) {
            roots.extend(root.canonicalize().ok().filter(|target| *target != root));
            roots.push(root);
        }
        Self {
            roots,
            unresolved: false,
            allow_sensitive,
        }
    }

    /// True when the FS API must refuse `real` (an already canonicalised path). Port of
    /// `isCredentialPath` in lib/host/path-credentials.ts.
    pub fn denies(&self, real: &Path) -> bool {
        if self.unresolved || self.roots.iter().any(|root| real.starts_with(root)) {
            return true;
        }
        if real.iter().any(is_env_file) {
            return true;
        }
        if real.iter().any(|name| {
            let name = name.to_string_lossy();
            DOTFILE_CREDENTIALS
                .iter()
                .any(|cred| name == *cred || name.starts_with(&format!("{cred}.")))
        }) {
            return true;
        }
        let base = real.file_name().unwrap_or_default().to_string_lossy();
        if !self.allow_sensitive && PRIVATE_KEY_BASENAMES.contains(&base.as_ref()) {
            return true;
        }
        base.to_ascii_lowercase().ends_with(".pem")
    }
}

/// One-off form of [`PathPolicy::denies`].
pub fn is_credential_path(real: &Path, layout: &HostLayout, allow_sensitive: bool) -> bool {
    PathPolicy::new(layout, allow_sensitive).denies(real)
}
