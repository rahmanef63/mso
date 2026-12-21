use std::fmt;

/// Errors returned to MCP and route callers. None of them carries the API key, request
/// bodies or provider response text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum DokployError {
    /// No Dokploy URL or key is configured for the selected connection.
    NotConfigured,
    /// An argument failed validation before anything was sent.
    Invalid(&'static str),
    /// The configured address is private, loopback (other than the same-host case) or metadata.
    AddressRefused,
    /// Dokploy answered with this status and the request was not retried further.
    Http(u16),
    /// Nothing reached Dokploy after every allowed attempt.
    Unreachable,
    /// The request may have reached Dokploy and reading Dokploy back could not show whether
    /// it took effect. Calling again with the same idempotency key resumes the check.
    Ambiguous(&'static str),
    /// More than one object matches a name that must be unique. Nothing is deleted.
    Duplicate {
        kind: &'static str,
        ids: Vec<String>,
    },
    /// Dokploy answered with a shape this client does not understand.
    Unexpected(&'static str),
    /// A write returned success but reading Dokploy back did not show it.
    Unverified(&'static str),
    /// The idempotency ledger could not be read or written.
    Ledger(&'static str),
}

impl fmt::Display for DokployError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NotConfigured => {
                write!(f, "Dokploy is not configured; run `mso provider set dokploy`")
            }
            Self::Invalid(what) => write!(f, "invalid Dokploy {what}"),
            Self::AddressRefused => write!(
                f,
                "Dokploy address not allowed (private / loopback / link-local / metadata)"
            ),
            Self::Http(status) => write!(f, "Dokploy HTTP {status}"),
            Self::Unreachable => write!(f, "Dokploy request failed"),
            Self::Ambiguous(what) => write!(
                f,
                "Dokploy {what} may or may not have happened; call again with the same idempotency key to check before anything is sent again"
            ),
            Self::Duplicate { kind, ids } => write!(
                f,
                "Dokploy has more than one {kind} with this name ({}); nothing was changed",
                ids.join(", ")
            ),
            Self::Unexpected(what) => write!(f, "Dokploy {what} returned an unexpected response"),
            Self::Unverified(what) => write!(f, "Dokploy {what} could not be verified"),
            Self::Ledger(what) => write!(f, "Dokploy idempotency ledger {what}"),
        }
    }
}

impl std::error::Error for DokployError {}
