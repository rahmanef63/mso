use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::error::DokployError;

/// How long a ledger entry is kept: a repeat of the same call within this window is
/// answered from the ledger.
pub const DEFAULT_TTL: Duration = Duration::from_secs(24 * 60 * 60);

/// One recorded intent.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum Entry {
    /// A deploy is part of an unfinished intent. `baseline` holds the deployment ids that
    /// existed before it, so a later call can tell whether a new deployment appeared.
    /// `sent` is true once the deploy request has gone out at least once; before that, a
    /// new deployment in Dokploy belongs to someone else and does not count.
    #[serde(rename_all = "camelCase")]
    DeployPending {
        application_id: String,
        baseline: Vec<String>,
        #[serde(default)]
        sent: bool,
        at: u64,
    },
    /// The intent finished; `result` is what the first call returned.
    #[serde(rename_all = "camelCase")]
    Done { result: Value, at: u64 },
}

impl Entry {
    fn at(&self) -> u64 {
        match self {
            Self::DeployPending { at, .. } | Self::Done { at, .. } => *at,
        }
    }
}

pub fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs())
        .unwrap_or(0)
}

/// Storage for idempotency entries. Keys never contain secrets.
pub trait Ledger: Send + Sync {
    fn get(&self, key: &str) -> Result<Option<Entry>, DokployError>;
    fn put(&self, key: &str, entry: Entry) -> Result<(), DokployError>;
    fn remove(&self, key: &str) -> Result<(), DokployError>;
}

/// In-memory ledger for tests and single-run tools.
#[derive(Debug, Default)]
pub struct MemoryLedger {
    entries: Mutex<BTreeMap<String, Entry>>,
}

impl Ledger for MemoryLedger {
    fn get(&self, key: &str) -> Result<Option<Entry>, DokployError> {
        let entries = self
            .entries
            .lock()
            .map_err(|_| DokployError::Ledger("is unavailable"))?;
        Ok(entries.get(key).cloned())
    }

    fn put(&self, key: &str, entry: Entry) -> Result<(), DokployError> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| DokployError::Ledger("is unavailable"))?;
        entries.insert(key.to_owned(), entry);
        Ok(())
    }

    fn remove(&self, key: &str) -> Result<(), DokployError> {
        let mut entries = self
            .entries
            .lock()
            .map_err(|_| DokployError::Ledger("is unavailable"))?;
        entries.remove(key);
        Ok(())
    }
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct LedgerFile {
    version: u32,
    entries: BTreeMap<String, Entry>,
}

/// JSON file ledger in the private MSO state directory, for example
/// `~/.mso/private/dokploy-idempotency.json`. Written atomically with mode 0600.
#[derive(Debug)]
pub struct FileLedger {
    path: PathBuf,
    ttl: Duration,
    guard: Mutex<()>,
}

impl FileLedger {
    pub fn new(path: impl Into<PathBuf>) -> Self {
        Self::with_ttl(path, DEFAULT_TTL)
    }

    pub fn with_ttl(path: impl Into<PathBuf>, ttl: Duration) -> Self {
        Self {
            path: path.into(),
            ttl,
            guard: Mutex::new(()),
        }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    fn load(&self) -> Result<LedgerFile, DokployError> {
        let mut file = match std::fs::read(&self.path) {
            Ok(bytes) => serde_json::from_slice::<LedgerFile>(&bytes)
                .map_err(|_| DokployError::Ledger("file is not valid JSON"))?,
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => LedgerFile {
                version: 1,
                entries: BTreeMap::new(),
            },
            Err(_) => return Err(DokployError::Ledger("could not be read")),
        };
        let oldest = now_secs().saturating_sub(self.ttl.as_secs());
        file.entries.retain(|_, entry| entry.at() >= oldest);
        Ok(file)
    }

    fn save(&self, file: &LedgerFile) -> Result<(), DokployError> {
        let dir = self
            .path
            .parent()
            .ok_or(DokployError::Ledger("path has no parent"))?;
        std::fs::create_dir_all(dir)
            .map_err(|_| DokployError::Ledger("directory could not be created"))?;
        let bytes = serde_json::to_vec_pretty(file)
            .map_err(|_| DokployError::Ledger("could not be encoded"))?;
        let tmp = self
            .path
            .with_extension(format!("tmp-{}", std::process::id()));
        write_private(&tmp, &bytes)?;
        std::fs::rename(&tmp, &self.path).map_err(|_| {
            let _ = std::fs::remove_file(&tmp);
            DokployError::Ledger("could not be written")
        })
    }

    fn update(&self, change: impl FnOnce(&mut LedgerFile)) -> Result<(), DokployError> {
        let _lock = self
            .guard
            .lock()
            .map_err(|_| DokployError::Ledger("is unavailable"))?;
        let mut file = self.load()?;
        change(&mut file);
        file.version = 1;
        self.save(&file)
    }
}

#[cfg(unix)]
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), DokployError> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create(true)
        .truncate(true)
        .mode(0o600)
        .open(path)
        .map_err(|_| DokployError::Ledger("could not be written"))?;
    file.write_all(bytes)
        .and_then(|()| file.sync_all())
        .map_err(|_| DokployError::Ledger("could not be written"))
}

#[cfg(not(unix))]
fn write_private(path: &Path, bytes: &[u8]) -> Result<(), DokployError> {
    std::fs::write(path, bytes).map_err(|_| DokployError::Ledger("could not be written"))
}

impl Ledger for FileLedger {
    fn get(&self, key: &str) -> Result<Option<Entry>, DokployError> {
        let _lock = self
            .guard
            .lock()
            .map_err(|_| DokployError::Ledger("is unavailable"))?;
        Ok(self.load()?.entries.get(key).cloned())
    }

    fn put(&self, key: &str, entry: Entry) -> Result<(), DokployError> {
        self.update(|file| {
            file.entries.insert(key.to_owned(), entry);
        })
    }

    fn remove(&self, key: &str) -> Result<(), DokployError> {
        self.update(|file| {
            file.entries.remove(key);
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_path(name: &str) -> PathBuf {
        std::env::temp_dir()
            .join(format!("mso-infra-ledger-{}-{name}", std::process::id()))
            .join("ledger.json")
    }

    #[test]
    fn file_ledger_round_trips_and_is_private() {
        let path = temp_path("round-trip");
        let ledger = FileLedger::new(&path);
        let entry = Entry::Done {
            result: serde_json::json!({"applicationId": "app_12345678"}),
            at: now_secs(),
        };
        ledger
            .put("deploy:key-12345678", entry.clone())
            .expect("put");
        assert_eq!(ledger.get("deploy:key-12345678").expect("get"), Some(entry));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(&path)
                .expect("metadata")
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        ledger.remove("deploy:key-12345678").expect("remove");
        assert_eq!(ledger.get("deploy:key-12345678").expect("get"), None);
        let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
    }

    #[test]
    fn file_ledger_drops_expired_entries() {
        let path = temp_path("expiry");
        let ledger = FileLedger::with_ttl(&path, Duration::from_secs(60));
        ledger
            .put(
                "old",
                Entry::Done {
                    result: Value::Null,
                    at: now_secs() - 3600,
                },
            )
            .expect("put");
        assert_eq!(ledger.get("old").expect("get"), None);
        let _ = std::fs::remove_dir_all(path.parent().expect("parent"));
    }
}
