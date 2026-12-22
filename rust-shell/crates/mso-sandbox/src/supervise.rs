//! Process tree: launcher -> init (PID 1 of the new namespace) -> command.
//!
//! The launcher and init forward termination signals and report the command's exit code
//! (128 + signal when it was killed). When init exits, the kernel kills every process
//! left in the namespace, so a timeout or abort leaves no stray grandchildren.

use std::ffi::CString;
use std::path::Path;

use nix::sys::prctl;
use nix::sys::signal::{kill, sigprocmask, SigSet, SigmaskHow, Signal};
use nix::sys::wait::{waitpid, WaitPidFlag, WaitStatus};
use nix::unistd::{chdir, execvpe, fork, ForkResult, Pid};

use crate::{namespaces, privileges, seccomp};

const FORWARDED: &[Signal] = &[
    Signal::SIGTERM,
    Signal::SIGINT,
    Signal::SIGHUP,
    Signal::SIGQUIT,
    Signal::SIGUSR1,
    Signal::SIGUSR2,
    Signal::SIGWINCH,
];

/// Exit code when the sandbox itself fails, as `env` and `timeout` use it.
pub const SANDBOX_FAILURE: i32 = 125;
pub const COMMAND_NOT_RUN: i32 = 127;

fn watched_signals() -> SigSet {
    let mut set = SigSet::empty();
    for sig in FORWARDED {
        set.add(*sig);
    }
    set.add(Signal::SIGCHLD);
    set
}

/// Waits for `target`, forwarding signals to it and reaping any other child.
fn forward_until_exit(target: Pid, set: &SigSet) -> i32 {
    loop {
        let Ok(sig) = set.wait() else { continue };
        if sig != Signal::SIGCHLD {
            let _ = kill(target, sig);
            continue;
        }
        loop {
            match waitpid(None, Some(WaitPidFlag::WNOHANG)) {
                Ok(WaitStatus::Exited(pid, code)) if pid == target => return code,
                Ok(WaitStatus::Signaled(pid, sig, _)) if pid == target => return 128 + sig as i32,
                Ok(WaitStatus::StillAlive) | Err(_) => break,
                Ok(_) => continue,
            }
        }
    }
}

pub struct Command<'a> {
    pub argv: &'a [String],
    pub env: &'a [(String, String)],
    pub cwd: Option<&'a Path>,
}

fn cstrings(values: impl Iterator<Item = String>) -> Result<Vec<CString>, String> {
    values
        .map(|v| CString::new(v).map_err(|_| "argument contains a NUL byte".to_string()))
        .collect()
}

/// Tries `step` in a child process, so a failure half way leaves the caller untouched.
/// (Ubuntu's AppArmor rule allows `unshare` and then refuses the uid map.)
pub fn probe(step: fn() -> Result<(), String>) -> Result<(), String> {
    // SAFETY: the launcher has started no threads, so the child may run arbitrary code.
    match unsafe { fork() } {
        Ok(ForkResult::Child) => match step() {
            Ok(()) => std::process::exit(0),
            Err(msg) => {
                eprintln!("mso-sandbox: {msg}");
                std::process::exit(1)
            }
        },
        Ok(ForkResult::Parent { child }) => match waitpid(child, None) {
            Ok(WaitStatus::Exited(_, 0)) => Ok(()),
            _ => Err("namespaces are not available".into()),
        },
        Err(e) => Err(format!("fork probe: {e}")),
    }
}

/// Replaces the current process with the command. Returns only on failure. `filter` is
/// set for a confined command, which also loses capabilities and stray descriptors.
pub fn exec_command(cmd: &Command<'_>, filter: Option<&seccompiler::BpfProgram>) -> i32 {
    let _ = sigprocmask(SigmaskHow::SIG_SETMASK, Some(&SigSet::empty()), None);
    let prepared = (|| -> Result<(Vec<CString>, Vec<CString>), String> {
        if filter.is_some() {
            privileges::seal_descriptors()?;
            privileges::drop_capabilities()?;
        }
        if let Some(dir) = cmd.cwd {
            chdir(dir).map_err(|e| format!("cwd {}: {e}", dir.display()))?;
        }
        prctl::set_no_new_privs().map_err(|e| format!("no_new_privs: {e}"))?;
        if let Some(program) = filter {
            seccomp::install(program)?;
        }
        let argv = cstrings(cmd.argv.iter().cloned())?;
        let env = cstrings(cmd.env.iter().map(|(k, v)| format!("{k}={v}")))?;
        Ok((argv, env))
    })();
    match prepared {
        Ok((argv, env)) => {
            let err = execvpe(&argv[0], &argv, &env).unwrap_err();
            eprintln!("mso-sandbox: cannot run {}: {err}", cmd.argv[0]);
            COMMAND_NOT_RUN
        }
        Err(msg) => {
            eprintln!("mso-sandbox: {msg}");
            SANDBOX_FAILURE
        }
    }
}

fn run_init(cmd: &Command<'_>, set: &SigSet) -> i32 {
    let _ = prctl::set_pdeathsig(Signal::SIGKILL);
    if let Err(msg) = namespaces::mount_private_proc() {
        eprintln!("mso-sandbox: {msg}");
        return SANDBOX_FAILURE;
    }
    let filter = match seccomp::build() {
        Ok(program) => program,
        Err(msg) => {
            eprintln!("mso-sandbox: {msg}");
            return SANDBOX_FAILURE;
        }
    };
    // SAFETY: init is single-threaded (it was just forked from the single-threaded
    // launcher), so the child may run arbitrary code before exec.
    match unsafe { fork() } {
        Ok(ForkResult::Child) => std::process::exit(exec_command(cmd, Some(&filter))),
        Ok(ForkResult::Parent { child }) => forward_until_exit(child, set),
        Err(e) => {
            eprintln!("mso-sandbox: fork command: {e}");
            SANDBOX_FAILURE
        }
    }
}

/// Call after `namespaces::enter` and `namespaces::apply`. Returns the exit code.
pub fn run_in_namespace(cmd: &Command<'_>) -> i32 {
    let set = watched_signals();
    if let Err(e) = sigprocmask(SigmaskHow::SIG_BLOCK, Some(&set), None) {
        eprintln!("mso-sandbox: block signals: {e}");
        return SANDBOX_FAILURE;
    }
    // SAFETY: the launcher has started no threads, so the child may run arbitrary code.
    match unsafe { fork() } {
        Ok(ForkResult::Child) => std::process::exit(run_init(cmd, &set)),
        Ok(ForkResult::Parent { child }) => forward_until_exit(child, &set),
        Err(e) => {
            eprintln!("mso-sandbox: fork init: {e}");
            SANDBOX_FAILURE
        }
    }
}
