//! The vault key: 32 random bytes, wiped from memory on drop.

use std::path::Path;

use zeroize::Zeroizing;

use crate::error::{Result, VaultError};
use crate::safe_fs;

pub const KEY_LEN: usize = 32;

/// Name of the systemd credential that carries the key (`LoadCredentialEncrypted=`).
pub const SYSTEMD_CREDENTIAL: &str = "mso-vault-key";

pub struct VaultKey(Zeroizing<[u8; KEY_LEN]>);

impl VaultKey {
    pub fn generate() -> Result<Self> {
        let mut bytes = Zeroizing::new([0u8; KEY_LEN]);
        getrandom::fill(bytes.as_mut()).map_err(|_| VaultError::InvalidKey)?;
        Ok(Self(bytes))
    }

    pub fn from_bytes(bytes: &[u8]) -> Result<Self> {
        let array: [u8; KEY_LEN] = bytes.try_into().map_err(|_| VaultError::InvalidKey)?;
        Ok(Self(Zeroizing::new(array)))
    }

    pub(crate) fn bytes(&self) -> &[u8; KEY_LEN] {
        &self.0
    }

    /// Reads the key systemd decrypted into `$CREDENTIALS_DIRECTORY`, if the service was
    /// started with `LoadCredentialEncrypted=mso-vault-key:...`.
    pub fn from_systemd() -> Result<Option<Self>> {
        let Some(dir) = std::env::var_os("CREDENTIALS_DIRECTORY") else {
            return Ok(None);
        };
        let path = Path::new(&dir).join(SYSTEMD_CREDENTIAL);
        match std::fs::read(&path) {
            Ok(bytes) => {
                let bytes = Zeroizing::new(bytes);
                Self::from_bytes(&bytes).map(Some)
            }
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(err) => Err(err.into()),
        }
    }

    /// Reads the owner-only key file at `path`, creating it with a new key if missing.
    /// Every sandbox profile hides the directory that holds it.
    pub fn load_or_create(path: &Path) -> Result<Self> {
        if let Some(bytes) = safe_fs::read_private(path)? {
            let bytes = Zeroizing::new(bytes);
            return Self::from_bytes(&bytes);
        }
        // Another process may be creating the key right now. Look again under the lock:
        // replacing a key makes everything sealed with it unreadable.
        safe_fs::ensure_private_dir(path.parent().ok_or(VaultError::Unsafe("path"))?)?;
        let lock = safe_fs::open_lock(path)?;
        lock.lock()?;
        if let Some(bytes) = safe_fs::read_private(path)? {
            let bytes = Zeroizing::new(bytes);
            return Self::from_bytes(&bytes);
        }
        let key = Self::generate()?;
        safe_fs::write_private(path, key.bytes())?;
        Ok(key)
    }
}

impl std::fmt::Debug for VaultKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("VaultKey(<redacted>)")
    }
}
