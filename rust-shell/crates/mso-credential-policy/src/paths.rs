//! Credential locations on the host: the FS API deny rule and the sandbox masks.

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

fn is_env_file(name: &str) -> bool {
    name.starts_with(".env") && name != ".env.example"
}

/// The paths a sandboxed child must not read, parents first. Paths that do not exist
/// are kept; the sandbox skips them. `.env*` files in the app directory are listed by
/// reading that directory.
pub fn sandbox_masks(profile: Profile, layout: &HostLayout) -> Vec<MaskEntry> {
    let mut entries: Vec<MaskEntry> = Vec::new();
    let mut push = |path: PathBuf, mask: Mask| {
        if !entries.iter().any(|e| e.path == path) {
            entries.push(MaskEntry { path, mask });
        }
    };
    for store in layout.mso_stores() {
        push(store, Mask::Hide);
    }
    if let Ok(dir) = std::fs::read_dir(&layout.app_dir) {
        let mut env_files: Vec<PathBuf> = dir
            .filter_map(Result::ok)
            .filter(|entry| entry.file_name().to_str().is_some_and(is_env_file))
            .map(|entry| entry.path())
            .collect();
        env_files.sort();
        for path in env_files {
            push(path, Mask::Hide);
        }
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
    entries
}

/// True when the FS API must refuse `real` (an already canonicalised path). Port of
/// `isCredentialPath` in lib/host/path-credentials.ts. `allow_sensitive` mirrors
/// `OS_FS_ALLOW_SENSITIVE=1`; MSO's own stores, `.env*` and `*.pem` stay denied.
pub fn is_credential_path(real: &Path, layout: &HostLayout, allow_sensitive: bool) -> bool {
    if layout
        .mso_stores()
        .iter()
        .any(|root| real.starts_with(root))
    {
        return true;
    }
    if !allow_sensitive
        && SENSITIVE_HOME
            .iter()
            .any(|name| real.starts_with(layout.home.join(name)))
    {
        return true;
    }
    let names: Vec<&str> = real.iter().filter_map(|c| c.to_str()).collect();
    if names.iter().any(|name| is_env_file(name)) {
        return true;
    }
    if names.iter().any(|name| {
        DOTFILE_CREDENTIALS
            .iter()
            .any(|cred| *name == *cred || name.starts_with(&format!("{cred}.")))
    }) {
        return true;
    }
    let base = real.file_name().and_then(|n| n.to_str()).unwrap_or("");
    if !allow_sensitive && PRIVATE_KEY_BASENAMES.contains(&base) {
        return true;
    }
    base.to_ascii_lowercase().ends_with(".pem")
}
