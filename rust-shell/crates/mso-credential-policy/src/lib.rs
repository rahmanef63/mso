//! Credential policy shared by the MSO file API and `mso-sandbox`.
//!
//! One source of truth for which host paths hold credentials and which environment
//! variables carry secrets. Design: `docs/HOST-CREDENTIAL-BOUNDARY.md` section 4.1.
//! Ported from `lib/host/path-credentials.ts` and `lib/host/child-env.ts`, extended with
//! the secret name and value shapes listed in the design.

pub mod env;
pub mod paths;
pub mod rc;
mod secret_shape;

pub use env::{augment_path, filter_env};
pub use paths::{is_credential_path, sandbox_masks, HostLayout, Mask, MaskEntry, PathPolicy};
pub use rc::sanitize_rc;
pub use secret_shape::{is_secret_name, value_looks_secret};

/// Who a child process works for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Profile {
    /// Owner terminal on an approved device: MSO's own stores are hidden, the owner's
    /// tool credentials (`~/.ssh`, `gh`, cloud CLIs) stay usable.
    Owner,
    /// MCP `exec` tokens, subagents, A2A, project scripts and managed-app jobs: MSO's
    /// stores and owner tool credential files are hidden, except `~/.ssh` (owner decision,
    /// 2026-12-21). The environment is an allow list.
    Agent,
}

impl Profile {
    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "owner" => Some(Self::Owner),
            "agent" => Some(Self::Agent),
            _ => None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Owner => "owner",
            Self::Agent => "agent",
        }
    }
}

#[cfg(test)]
mod tests {
    use super::Profile;

    #[test]
    fn profile_round_trips() {
        for profile in [Profile::Owner, Profile::Agent] {
            assert_eq!(Profile::parse(profile.as_str()), Some(profile));
        }
        assert_eq!(Profile::parse("root"), None);
    }
}
