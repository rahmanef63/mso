//! Encrypted credential store for MSO (docs/HOST-CREDENTIAL-BOUNDARY.md section 4.4).
//!
//! One owner-only JSON file holds one record per secret. Each value is sealed with
//! XChaCha20-Poly1305; the record id and revision are associated data, so a record whose
//! value, id or revision was edited, or that was swapped with another, fails to open.
//! Restoring a complete older record, or an older copy of the file, is not detected.
//! Metadata (provider, label, scope) stays readable for the UI.
//!
//! Encryption at rest protects copies of the file (backups, zip exports, sync, git). The
//! boundary against agents is `mso-sandbox`, which hides the vault directory.

mod error;
mod key;
mod safe_fs;

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use chacha20poly1305::aead::{Aead, KeyInit, Payload};
use chacha20poly1305::{XChaCha20Poly1305, XNonce};
use serde::{Deserialize, Serialize};
use zeroize::Zeroizing;

pub use error::{Result, VaultError};
pub use key::{VaultKey, KEY_LEN, SYSTEMD_CREDENTIAL};

const FORMAT_VERSION: u32 = 1;
const NONCE_LEN: usize = 24;

#[derive(Serialize, Deserialize, Default)]
struct VaultFile {
    version: u32,
    records: BTreeMap<String, StoredRecord>,
}

#[derive(Serialize, Deserialize, Clone)]
struct StoredRecord {
    rev: u64,
    #[serde(default)]
    meta: BTreeMap<String, String>,
    nonce: String,
    ct: String,
}

/// What `list` returns: everything except the value.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RecordInfo {
    pub id: String,
    pub rev: u64,
    pub meta: BTreeMap<String, String>,
}

pub struct Vault {
    path: PathBuf,
    cipher: XChaCha20Poly1305,
}

/// Record ids: `provider/user/connection/field` style, no whitespace or `..`.
fn valid_id(id: &str) -> bool {
    let mut chars = id.chars();
    matches!(chars.next(), Some(c) if c.is_ascii_alphanumeric())
        && id.len() <= 200
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ':' | '/' | '-'))
        && !id.contains("..")
}

fn aad(id: &str, rev: u64) -> Vec<u8> {
    format!("mso-vault/v{FORMAT_VERSION}\0{id}\0{rev}").into_bytes()
}

impl Vault {
    /// No IO happens until the first call.
    pub fn new(path: impl Into<PathBuf>, key: &VaultKey) -> Self {
        let cipher = XChaCha20Poly1305::new(key.bytes().into());
        Self {
            path: path.into(),
            cipher,
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn load(&self) -> Result<VaultFile> {
        let Some(bytes) = safe_fs::read_private(&self.path)? else {
            return Ok(VaultFile {
                version: FORMAT_VERSION,
                records: BTreeMap::new(),
            });
        };
        let file: VaultFile = serde_json::from_slice(&bytes).map_err(|_| VaultError::Corrupt)?;
        if file.version != FORMAT_VERSION {
            return Err(VaultError::Corrupt);
        }
        Ok(file)
    }

    fn save(&self, file: &VaultFile) -> Result<()> {
        let bytes = serde_json::to_vec_pretty(file).map_err(|_| VaultError::Corrupt)?;
        safe_fs::write_private(&self.path, &bytes)
    }

    fn mutate<T>(&self, f: impl FnOnce(&mut VaultFile) -> Result<T>) -> Result<T> {
        if let Some(dir) = self.path.parent() {
            safe_fs::ensure_private_dir(dir)?;
        }
        let lock = safe_fs::open_lock(&self.path)?;
        lock.lock()?;
        let mut file = self.load()?;
        let out = f(&mut file)?;
        self.save(&file)?;
        lock.unlock()?;
        Ok(out)
    }

    pub fn list(&self) -> Result<Vec<RecordInfo>> {
        Ok(self
            .load()?
            .records
            .into_iter()
            .map(|(id, rec)| RecordInfo {
                id,
                rev: rec.rev,
                meta: rec.meta,
            })
            .collect())
    }

    /// Decrypts one value. The returned string is wiped when dropped.
    pub fn get(&self, id: &str) -> Result<Option<Zeroizing<String>>> {
        if !valid_id(id) {
            return Err(VaultError::InvalidId);
        }
        let file = self.load()?;
        let Some(rec) = file.records.get(id) else {
            return Ok(None);
        };
        let nonce = B64.decode(&rec.nonce).map_err(|_| VaultError::Corrupt)?;
        let ct = B64.decode(&rec.ct).map_err(|_| VaultError::Corrupt)?;
        let nonce: [u8; NONCE_LEN] = nonce.try_into().map_err(|_| VaultError::Corrupt)?;
        let aad = aad(id, rec.rev);
        let plain = self
            .cipher
            .decrypt(
                &XNonce::from(nonce),
                Payload {
                    msg: &ct,
                    aad: &aad,
                },
            )
            .map_err(|_| VaultError::Decrypt)?;
        let plain = Zeroizing::new(plain);
        let text = std::str::from_utf8(&plain).map_err(|_| VaultError::Corrupt)?;
        Ok(Some(Zeroizing::new(text.to_owned())))
    }

    /// Stores `value` under `id` with fresh revision and nonce. Returns the revision.
    pub fn put(&self, id: &str, value: &str, meta: BTreeMap<String, String>) -> Result<u64> {
        if !valid_id(id) {
            return Err(VaultError::InvalidId);
        }
        self.mutate(|file| {
            let rev = file
                .records
                .get(id)
                .map_or(Some(1), |r| r.rev.checked_add(1));
            let rev = rev.ok_or(VaultError::Corrupt)?;
            let mut nonce = [0u8; NONCE_LEN];
            getrandom::fill(&mut nonce).map_err(|_| VaultError::InvalidKey)?;
            let aad = aad(id, rev);
            let ct = self
                .cipher
                .encrypt(
                    &XNonce::from(nonce),
                    Payload {
                        msg: value.as_bytes(),
                        aad: &aad,
                    },
                )
                .map_err(|_| VaultError::Decrypt)?;
            file.records.insert(
                id.to_owned(),
                StoredRecord {
                    rev,
                    meta,
                    nonce: B64.encode(nonce),
                    ct: B64.encode(ct),
                },
            );
            Ok(rev)
        })
    }

    /// Removes `id`. Returns whether it existed.
    pub fn delete(&self, id: &str) -> Result<bool> {
        if !valid_id(id) {
            return Err(VaultError::InvalidId);
        }
        self.mutate(|file| Ok(file.records.remove(id).is_some()))
    }
}

#[cfg(test)]
mod tests {
    use super::{valid_id, XChaCha20Poly1305};

    /// Fails to compile when the cipher's optional `zeroize` feature is off.
    #[test]
    fn cipher_wipes_its_key_on_drop() {
        fn wiped<T: zeroize::ZeroizeOnDrop>() {}
        wiped::<XChaCha20Poly1305>();
    }

    #[test]
    fn ids() {
        assert!(valid_id("github/rahman/gh-rahmanef63/apiKey"));
        assert!(valid_id("env:OS_SESSION_SECRET"));
        assert!(!valid_id(""));
        assert!(!valid_id("../escape"));
        assert!(!valid_id("a/../b"));
        assert!(!valid_id("has space"));
        assert!(!valid_id("/leading"));
    }
}
