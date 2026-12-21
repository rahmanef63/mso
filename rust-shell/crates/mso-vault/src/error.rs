use std::fmt;

/// Vault errors. None of them carries a secret value.
#[derive(Debug)]
pub enum VaultError {
    Io(std::io::Error),
    /// A file or directory failed an ownership, mode or symlink check.
    Unsafe(&'static str),
    /// The vault file is not valid JSON of the expected version.
    Corrupt,
    /// Authentication failed: wrong key, or a record was changed or moved.
    Decrypt,
    InvalidId,
    InvalidKey,
    TooLarge,
}

impl fmt::Display for VaultError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Io(err) => write!(f, "vault io error: {}", err.kind()),
            Self::Unsafe(what) => write!(f, "vault refused an unsafe {what}"),
            Self::Corrupt => f.write_str("vault file is corrupt"),
            Self::Decrypt => f.write_str("vault record failed authentication"),
            Self::InvalidId => f.write_str("invalid vault record id"),
            Self::InvalidKey => f.write_str("invalid vault key"),
            Self::TooLarge => f.write_str("vault file is too large"),
        }
    }
}

impl std::error::Error for VaultError {}

impl From<std::io::Error> for VaultError {
    fn from(err: std::io::Error) -> Self {
        Self::Io(err)
    }
}

pub type Result<T> = std::result::Result<T, VaultError>;
