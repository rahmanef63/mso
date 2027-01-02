//! Which runtime owns each route while MSO moves from Bun to Rust.
//!
//! The replacement server (`mso-server`) and the shell host both read this table, so one
//! line moves a group and reverting that line moves it back (`docs/RUST-PORT.md`).

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Owner {
    Rust,
    Bun,
}

/// Viewer read on the development server only. The shell still forwards status.
pub const STATUS: &str = "/api/status";

/// Who is signed in: `GET` only, answered by the `mso-session` crate.
pub const AUTH_ME: &str = "/api/auth/me";

/// Viewer read on the development server only. Installed routing is unchanged.
pub const APPS: &str = "/api/v1/apps";

/// Only the preferences read moves. Bun still owns POST.
pub const ACCOUNT: &str = "/api/auth/account";
pub const DEVICES: &str = "/api/auth/devices";
pub const PREFS: &str = "/api/prefs";

pub const FEATURES: &str = "/api/v1/features";
pub const FEATURE_ASSET: &str = "/api/v1/features/[id]/asset/[...path]";
pub const SHELL_APP_SESSION: &str = "/api/v1/shell-apps/[id]/session";
pub const STOCK: &str = "/api/v1/stock/search";
pub const AUTOMATION: &str = "/api/v1/sys/update/automation";

/// Only the paired development listener has a private Bun authority.
pub const PACKAGES: &str = "/api/v1/sys/packages";

/// Explicit rejection methods and the headless catalog on the development listener.
pub const A2A: &str = "/a2a/v1";
pub const EDITOR: &str = "/api/v1/editor/exec";
pub const TRANSFER: &str = "/api/v1/integrations/transfer";
pub const SHELL_APPS: &str = "/api/v1/shell-apps";
pub const WORKFLOW_EMBEDS: &str = "/api/v1/workflow-embeds";
pub const MCP: &str = "/mcp";
pub const DELETE_ONLY: &[&str] = &[MCP];

/// OPTIONS only, with a separate private origin and error authority.
pub const MCP_PREFLIGHT: &str = MCP;

pub fn feature_asset_parts(path: &str) -> Option<(&str, &str)> {
    let (id, tail) = path.strip_prefix("/api/v1/features/")?.split_once('/')?;
    let file = tail.strip_prefix("asset/")?;
    (!id.is_empty() && !file.is_empty()).then_some((id, file))
}

/// The single dynamic segment of `/api/v1/artcraft/jobs/[id]`.
pub fn artcraft_job_id(path: &str) -> Option<&str> {
    let rest = path.strip_prefix("/api/v1/artcraft/jobs/")?;
    (!rest.is_empty() && !rest.contains('/')).then_some(rest)
}

/// The `[id]` segment for the session handoff route, with or without a trailing slash.
pub fn shell_app_session_id(path: &str) -> Option<&str> {
    let (id, tail) = path.strip_prefix("/api/v1/shell-apps/")?.split_once('/')?;
    let tail = tail.strip_suffix('/').unwrap_or(tail);
    (!id.is_empty() && tail == "session").then_some(id)
}

/// Installation metadata is an owner read on the development server only.
pub const APP_CATALOG: &str = "/api/v1/app-catalog";

/// Only mso-server reads its own configured origin. The cockpit retains the Bun document.
pub const MCP_CLIENT_METADATA: &str = "/api/integrations/mcp/client-metadata";

pub const AUTHORIZATION_SERVER: &str = "/.well-known/oauth-authorization-server";
pub const PROTECTED_RESOURCE: &str = "/.well-known/oauth-protected-resource";
pub const MCP_RESOURCE: &str = "/.well-known/oauth-protected-resource/mcp";
pub const AGENT_CARD: &str = "/.well-known/agent-card.json";

/// ArtCraft read group on the development listener.
pub const ARTCRAFT: &str = "/api/v1/artcraft";
pub const ARTCRAFT_JOBS: &str = "/api/v1/artcraft/jobs";
pub const ARTCRAFT_JOB: &str = "/api/v1/artcraft/jobs/[id]";
pub const ARTCRAFT_ARTIFACT: &str = "/api/v1/artcraft/preview/artifact";

/// Explicit CORS preflights have their own ledger entries. The cockpit
/// proxy is unchanged and does not add OPTIONS to its GET policy.
pub const DISCOVERY_OPTIONS: &[&str] = &[AUTHORIZATION_SERVER, PROTECTED_RESOURCE, MCP_RESOURCE];

/// Only the CORS check moves. Page reads and POST handlers remain with Bun.
pub const REGISTER: &str = "/oauth/register";
pub const SETUP: &str = "/api/integrations/setup";
pub const PREFLIGHT_ONLY: &[&str] = &[REGISTER, SETUP];

/// Owner-only history reads on the development server. Installed routing stays with Bun.
pub const AUDIT: &str = "/api/v1/sys/audit";
pub const ACTIVITY: &str = "/api/mcp/activity";

/// Owner-only state reads on the development server. Bun keeps POST.
pub const CHANNELS: &str = "/api/v1/channels";
pub const AGENT_PROFILES: &str = "/api/v1/agent-profiles";
pub const COMPOSIO_SESSION: &str = "/api/v1/integrations/composio/session";
/// Only the owner memory read moves. Bun keeps POST and DELETE, and threads.
pub const MEMORY: &str = "/api/memory";
/// Only the Camoufox viewer session read moves. Bun keeps other Camoufox routes.
pub const CAMOUFOX_SESSION: &str = "/api/v1/camoufox/session";

/// Exact paths, the feature asset pattern, or prefixes ending in `/*`. The first match wins; anything unlisted
/// stays on Bun.
pub const ROUTES: &[(&str, Owner)] = &[
    // Only in `mso-server`. The shell host keeps forwarding it: the answer names the Bun
    // process, and the installer uses that to prove that Bun restarted.
    ("/api/health", Owner::Rust),
    (STATUS, Owner::Rust),
    (MCP_CLIENT_METADATA, Owner::Rust),
    (AUTHORIZATION_SERVER, Owner::Rust),
    (PROTECTED_RESOURCE, Owner::Rust),
    (MCP_RESOURCE, Owner::Rust),
    // The cockpit requires an explicit matching worker build. Otherwise Bun owns the cache key.
    (crate::service_worker::PATH, Owner::Rust),
    (crate::changelog::PATH, Owner::Rust),
    (crate::sys_api::STATS, Owner::Rust),
    (crate::sys_api::PROCESSES, Owner::Rust),
    (AUTH_ME, Owner::Rust),
    (AGENT_CARD, Owner::Rust),
    (APPS, Owner::Rust),
    (ACCOUNT, Owner::Rust),
    (DEVICES, Owner::Rust),
    (EDITOR, Owner::Rust),
    (TRANSFER, Owner::Rust),
    (SHELL_APPS, Owner::Rust),
    (SHELL_APP_SESSION, Owner::Rust),
    (WORKFLOW_EMBEDS, Owner::Rust),
    (A2A, Owner::Rust),
    (PREFS, Owner::Rust),
    (FEATURES, Owner::Rust),
    (FEATURE_ASSET, Owner::Rust),
    (STOCK, Owner::Rust),
    (AUTOMATION, Owner::Rust),
    (APP_CATALOG, Owner::Rust),
    (crate::fs_files::READ, Owner::Rust),
    (crate::fs_files::USAGE, Owner::Rust),
    (crate::fs_files::LIST, Owner::Rust),
    (crate::fs_files::SEARCH, Owner::Rust),
    // Thumbnails (`thumb=1`) are still made by Bun.
    (crate::fs_files::RAW, Owner::Rust),
    (AUDIT, Owner::Rust),
    (ACTIVITY, Owner::Rust),
    (CHANNELS, Owner::Rust),
    (COMPOSIO_SESSION, Owner::Rust),
    (AGENT_PROFILES, Owner::Rust),
    (MEMORY, Owner::Rust),
    (CAMOUFOX_SESSION, Owner::Rust),
    (ARTCRAFT, Owner::Rust),
    (ARTCRAFT_JOBS, Owner::Rust),
    (ARTCRAFT_JOB, Owner::Rust),
    (ARTCRAFT_ARTIFACT, Owner::Rust),
];

/// Explicit method ownership on the development server. Implicit HEAD
/// is a router behavior and does not contribute a separate ledger entry.
pub fn method_owner(method: &str, path: &str) -> Owner {
    match method {
        "GET" => owner_of(path),
        "DELETE" if DELETE_ONLY.contains(&path) => Owner::Rust,
        "OPTIONS" if DISCOVERY_OPTIONS.contains(&path) || PREFLIGHT_ONLY.contains(&path) => {
            Owner::Rust
        }
        _ => Owner::Bun,
    }
}

/// Development ownership of the GET handler.
pub fn owner_of(path: &str) -> Owner {
    let path = if feature_asset_parts(path).is_some() {
        FEATURE_ASSET
    } else if artcraft_job_id(path).is_some() {
        ARTCRAFT_JOB
    } else if shell_app_session_id(path).is_some() {
        SHELL_APP_SESSION
    } else {
        path
    };
    ROUTES
        .iter()
        .find(|(pattern, _)| match pattern.strip_suffix("/*") {
            Some(prefix) => {
                path == prefix
                    || path
                        .strip_prefix(prefix)
                        .is_some_and(|rest| rest.starts_with('/'))
            }
            None => *pattern == path,
        })
        .map_or(Owner::Bun, |(_, owner)| *owner)
}

/// Whether the shell host answers host metrics itself unless told otherwise. The readers
/// need Linux `/proc`; other systems keep the Bun path.
pub fn native_metrics_by_default() -> bool {
    cfg!(target_os = "linux")
        && [crate::sys_api::STATS, crate::sys_api::PROCESSES]
            .iter()
            .all(|path| owner_of(path) == Owner::Rust)
}

/// Whether the shell host checks sessions for `AUTH_ME` itself unless told otherwise. It
/// was compared with Bun on Linux only, so other systems keep the Bun path.
pub fn native_session_by_default() -> bool {
    cfg!(target_os = "linux") && owner_of(AUTH_ME) == Owner::Rust
}

/// Whether the shell host answers file reads itself unless told otherwise. The rules need
/// Linux descriptors; other systems keep the Bun path.
pub fn native_files_by_default() -> bool {
    cfg!(target_os = "linux")
        && crate::fs_files::ROUTES
            .iter()
            .all(|path| owner_of(path) == Owner::Rust)
}
