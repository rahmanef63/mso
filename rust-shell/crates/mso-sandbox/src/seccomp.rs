//! Seccomp filter for the command.
//!
//! Kernel keyrings are shared by every process of the same uid and are not namespaced,
//! so a key that MSO or a CLI puts there would be readable from the sandbox. The filter
//! makes the keyring calls fail with EPERM. Everything else is allowed: mounts are
//! already locked (see `namespaces`), and other processes are invisible in the PID
//! namespace, so denying `ptrace`, `mount` or `unshare` would only break tools such as
//! debuggers or a browser's own sandbox without protecting a credential.

use std::collections::BTreeMap;

use seccompiler::{BpfProgram, SeccompAction, SeccompFilter, SeccompRule, TargetArch};

pub const DENIED: &[(i64, &str)] = &[
    (libc::SYS_keyctl, "keyctl"),
    (libc::SYS_add_key, "add_key"),
    (libc::SYS_request_key, "request_key"),
];

pub fn build() -> Result<BpfProgram, String> {
    let arch =
        TargetArch::try_from(std::env::consts::ARCH).map_err(|e| format!("seccomp arch: {e:?}"))?;
    let rules: BTreeMap<i64, Vec<SeccompRule>> =
        DENIED.iter().map(|(nr, _)| (*nr, Vec::new())).collect();
    let filter = SeccompFilter::new(
        rules,
        SeccompAction::Allow,
        SeccompAction::Errno(libc::EPERM as u32),
        arch,
    )
    .map_err(|e| format!("seccomp filter: {e}"))?;
    BpfProgram::try_from(filter).map_err(|e| format!("seccomp compile: {e}"))
}

/// Installs the filter on the calling thread. `no_new_privs` must already be set.
pub fn install(program: &BpfProgram) -> Result<(), String> {
    seccompiler::apply_filter(program).map_err(|e| format!("seccomp install: {e}"))
}

#[cfg(test)]
mod tests {
    #[test]
    fn filter_builds_for_this_architecture() {
        assert!(super::build().is_ok());
    }
}
