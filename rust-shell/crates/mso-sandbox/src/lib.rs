//! `mso-sandbox`: starts an MSO child process without access to host credentials.
//!
//! Design: docs/HOST-CREDENTIAL-BOUNDARY.md section 4.2. Every exec, job, PTY, project
//! script, function and managed-app job is started as
//! `mso-sandbox --profile <owner|agent> ... -- <command>`. The launcher:
//!
//! 1. builds the child environment from `mso-credential-policy` (secrets removed);
//! 2. enters new user, mount, PID and IPC namespaces;
//! 3. hides MSO's stores and, for agents, owner tool credentials (`~/.ssh` stays
//!    readable by the owner's decision), and rewrites shell start-up files;
//! 4. runs the command under a small init with a private `/proc`, no capabilities, no
//!    inherited descriptors, `no_new_privs` and a seccomp filter on kernel keyrings.
//!
//! If the namespaces cannot be created the agent profile refuses to run (fail closed).

mod namespaces;
mod options;
mod privileges;
mod seccomp;
mod ssh_compat;
mod supervise;

use std::path::{Path, PathBuf};

use mso_credential_policy::{augment_path, filter_env, sandbox_masks, HostLayout, Profile};

pub use namespaces::Applied;
pub use options::{parse, Options, USAGE};
pub use supervise::{COMMAND_NOT_RUN, SANDBOX_FAILURE};

/// Hardening for the MSO server process itself: no core dumps and no `/proc/<pid>/mem`
/// or `environ` access for other processes of the same user. Call once at start-up.
pub fn harden_current_process() -> Result<(), String> {
    nix::sys::prctl::set_dumpable(false).map_err(|e| format!("set_dumpable: {e}"))
}

/// The environment the command receives.
pub fn child_env(opts: &Options) -> Vec<(String, String)> {
    let allow: Vec<&str> = opts.allow_env.iter().map(String::as_str).collect();
    // `std::env::vars` panics on a value that is not UTF-8; such a variable is dropped.
    let vars = std::env::vars_os()
        .filter_map(|(k, v)| Some((k.into_string().ok()?, v.into_string().ok()?)));
    let mut env = filter_env(opts.profile, vars, &allow);
    let path = env
        .iter()
        .find(|(k, _)| k == "PATH")
        .map(|(_, v)| v.clone());
    env.retain(|(k, _)| k != "PATH" && k != "HOME");
    env.push(("HOME".into(), opts.home.to_string_lossy().into_owned()));
    env.push(("PATH".into(), augment_path(&opts.home, path.as_deref())));
    env
}

fn layout(opts: &Options) -> HostLayout {
    let app_dir = opts.app_dir.clone().unwrap_or_else(|| PathBuf::from("."));
    let mut layout = HostLayout::new(&opts.home, app_dir);
    if let Some(mso_home) = &opts.mso_home {
        layout.mso_home = mso_home.clone();
    }
    layout.extra_stores = opts.hide.clone();
    layout
}

/// Runs the command and returns its exit code.
pub fn run(opts: &Options) -> i32 {
    let env = child_env(opts);
    let mut cmd = supervise::Command {
        argv: &opts.command,
        env: &env,
        cwd: opts.cwd.as_deref(),
    };
    if opts.profile == Profile::Owner && opts.allow_unconfined {
        if let Err(msg) = supervise::probe(namespaces::enter) {
            eprintln!("mso-sandbox: running unconfined (owner opt-out): {msg}");
            return supervise::exec_command(&cmd, None);
        }
    }
    // The inherited working directory was opened below the masks. Entering it again by
    // path lands on the mask instead.
    let cwd = match std::env::current_dir() {
        Ok(dir) => dir.join(opts.cwd.as_deref().unwrap_or(Path::new("."))),
        Err(error) => {
            eprintln!("mso-sandbox: working directory: {error}");
            return SANDBOX_FAILURE;
        }
    };
    cmd.cwd = Some(&cwd);
    if let Err(msg) = namespaces::enter() {
        eprintln!("mso-sandbox: sandbox_unavailable: {msg}");
        return SANDBOX_FAILURE;
    }
    let masks = match sandbox_masks(opts.profile, &layout(opts)) {
        Ok(masks) => masks,
        Err(error) => {
            eprintln!("mso-sandbox: cannot enumerate app credentials: {error}");
            return SANDBOX_FAILURE;
        }
    };
    if let Err(msg) = namespaces::apply(&masks) {
        eprintln!("mso-sandbox: {msg}");
        return SANDBOX_FAILURE;
    }
    if let Err(error) = std::env::set_current_dir(&cwd) {
        eprintln!("mso-sandbox: cwd {}: {error}", cwd.display());
        return SANDBOX_FAILURE;
    }
    supervise::run_in_namespace(&cmd)
}
