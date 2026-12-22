use std::collections::BTreeMap;
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;

use mso_vault::{Vault, VaultError, VaultKey};

struct TempDir(PathBuf);

impl TempDir {
    fn new(tag: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("mso-vault-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        Self(dir)
    }
    fn vault_path(&self) -> PathBuf {
        self.0.join("vault").join("vault.json")
    }
}

impl Drop for TempDir {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn meta(provider: &str) -> BTreeMap<String, String> {
    BTreeMap::from([("provider".to_string(), provider.to_string())])
}

#[test]
fn round_trip_and_metadata_listing() {
    let tmp = TempDir::new("roundtrip");
    let key = VaultKey::generate().unwrap();
    let vault = Vault::new(tmp.vault_path(), &key);
    assert_eq!(
        vault
            .put("github/rahman/apiKey", "placeholder-1", meta("github"))
            .unwrap(),
        1
    );
    assert_eq!(
        vault
            .put("github/rahman/apiKey", "placeholder-2", meta("github"))
            .unwrap(),
        2
    );
    assert_eq!(
        vault.get("github/rahman/apiKey").unwrap().unwrap().as_str(),
        "placeholder-2"
    );
    let list = vault.list().unwrap();
    assert_eq!(list.len(), 1);
    assert_eq!(list[0].rev, 2);
    assert_eq!(list[0].meta["provider"], "github");
    assert!(vault.get("missing/id").unwrap().is_none());
    assert!(vault.delete("github/rahman/apiKey").unwrap());
    assert!(vault.get("github/rahman/apiKey").unwrap().is_none());
}

#[test]
fn file_holds_no_plaintext_and_is_owner_only() {
    let tmp = TempDir::new("plaintext");
    let key = VaultKey::generate().unwrap();
    let vault = Vault::new(tmp.vault_path(), &key);
    vault
        .put(
            "cloudflare/apiToken",
            "visible-marker-value",
            meta("cloudflare"),
        )
        .unwrap();
    let raw = std::fs::read_to_string(tmp.vault_path()).unwrap();
    assert!(!raw.contains("visible-marker-value"));
    let mode = std::fs::metadata(tmp.vault_path())
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(mode & 0o777, 0o600);
    let dir_mode = std::fs::metadata(tmp.vault_path().parent().unwrap())
        .unwrap()
        .permissions()
        .mode();
    assert_eq!(dir_mode & 0o777, 0o700);
}

#[test]
fn wrong_key_fails_authentication() {
    let tmp = TempDir::new("wrongkey");
    let vault = Vault::new(tmp.vault_path(), &VaultKey::generate().unwrap());
    vault.put("a/b", "placeholder", BTreeMap::new()).unwrap();
    let other = Vault::new(tmp.vault_path(), &VaultKey::generate().unwrap());
    assert!(matches!(other.get("a/b"), Err(VaultError::Decrypt)));
}

#[test]
fn swapped_or_rolled_back_records_fail() {
    let tmp = TempDir::new("swap");
    let key = VaultKey::generate().unwrap();
    let vault = Vault::new(tmp.vault_path(), &key);
    vault
        .put("a/one", "placeholder-one", BTreeMap::new())
        .unwrap();
    vault
        .put("a/two", "placeholder-two", BTreeMap::new())
        .unwrap();
    let mut json: serde_json::Value =
        serde_json::from_slice(&std::fs::read(tmp.vault_path()).unwrap()).unwrap();
    let one = json["records"]["a/one"].clone();
    json["records"]["a/two"]["nonce"] = one["nonce"].clone();
    json["records"]["a/two"]["ct"] = one["ct"].clone();
    json["records"]["a/one"]["rev"] = serde_json::json!(7);
    std::fs::write(tmp.vault_path(), serde_json::to_vec(&json).unwrap()).unwrap();
    assert!(
        matches!(vault.get("a/two"), Err(VaultError::Decrypt)),
        "moved record"
    );
    assert!(
        matches!(vault.get("a/one"), Err(VaultError::Decrypt)),
        "changed revision"
    );
}

#[test]
fn group_readable_or_symlinked_file_is_refused() {
    let tmp = TempDir::new("unsafe");
    let key = VaultKey::generate().unwrap();
    let vault = Vault::new(tmp.vault_path(), &key);
    vault.put("a/b", "placeholder", BTreeMap::new()).unwrap();
    std::fs::set_permissions(tmp.vault_path(), std::fs::Permissions::from_mode(0o640)).unwrap();
    assert!(matches!(vault.get("a/b"), Err(VaultError::Unsafe(_))));
    std::fs::set_permissions(tmp.vault_path(), std::fs::Permissions::from_mode(0o600)).unwrap();

    let link = tmp.0.join("vault").join("link.json");
    std::os::unix::fs::symlink(tmp.vault_path(), &link).unwrap();
    let linked = Vault::new(&link, &key);
    assert!(matches!(linked.get("a/b"), Err(VaultError::Unsafe(_))));
}

#[test]
fn key_file_is_created_once_and_reused() {
    let tmp = TempDir::new("keyfile");
    let key_path = tmp.0.join("keys").join("vault.key");
    let first = VaultKey::load_or_create(&key_path).unwrap();
    let vault = Vault::new(tmp.vault_path(), &first);
    vault.put("a/b", "placeholder", BTreeMap::new()).unwrap();
    let again = VaultKey::load_or_create(&key_path).unwrap();
    let reopened = Vault::new(tmp.vault_path(), &again);
    assert_eq!(
        reopened.get("a/b").unwrap().unwrap().as_str(),
        "placeholder"
    );
    let mode = std::fs::metadata(&key_path).unwrap().permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    assert_eq!(format!("{again:?}"), "VaultKey(<redacted>)");
}

#[test]
fn concurrent_writers_keep_every_record() {
    let tmp = TempDir::new("concurrent");
    let key_bytes = [7u8; 32];
    let path = tmp.vault_path();
    let handles: Vec<_> = (0..8)
        .map(|i| {
            let path = path.clone();
            std::thread::spawn(move || {
                let key = VaultKey::from_bytes(&key_bytes).unwrap();
                let vault = Vault::new(path, &key);
                for j in 0..5 {
                    vault
                        .put(&format!("t{i}/r{j}"), "placeholder", BTreeMap::new())
                        .unwrap();
                }
            })
        })
        .collect();
    for handle in handles {
        handle.join().unwrap();
    }
    let vault = Vault::new(&path, &VaultKey::from_bytes(&key_bytes).unwrap());
    assert_eq!(vault.list().unwrap().len(), 40);
}

#[test]
fn invalid_ids_are_rejected() {
    let tmp = TempDir::new("ids");
    let vault = Vault::new(tmp.vault_path(), &VaultKey::generate().unwrap());
    assert!(matches!(
        vault.put("../x", "v", BTreeMap::new()),
        Err(VaultError::InvalidId)
    ));
    assert!(matches!(vault.get(""), Err(VaultError::InvalidId)));
}

/// Two processes starting at once must agree on one key. The loser used to keep a key
/// that was no longer on disk, and everything it sealed was lost.
#[test]
fn concurrent_first_starts_share_one_key() {
    for round in 0..20 {
        let tmp = TempDir::new(&format!("keyrace-{round}"));
        let key_path = tmp.0.join("keys").join("vault.key");
        let start = std::sync::Arc::new(std::sync::Barrier::new(6));
        let handles: Vec<_> = (0..6)
            .map(|i| {
                let (key_path, vault_path) = (key_path.clone(), tmp.vault_path());
                let start = start.clone();
                std::thread::spawn(move || {
                    start.wait();
                    let key = VaultKey::load_or_create(&key_path).unwrap();
                    Vault::new(vault_path, &key)
                        .put(&format!("r{i}"), "placeholder", BTreeMap::new())
                        .unwrap();
                })
            })
            .collect();
        for handle in handles {
            handle.join().unwrap();
        }
        let vault = Vault::new(
            tmp.vault_path(),
            &VaultKey::load_or_create(&key_path).unwrap(),
        );
        for i in 0..6 {
            assert!(vault.get(&format!("r{i}")).unwrap().is_some(), "r{i}");
        }
        assert_eq!(std::fs::read_dir(tmp.0.join("keys")).unwrap().count(), 2);
    }
}

/// Written by chacha20poly1305 0.10. Vaults on disk must survive a cipher upgrade.
#[test]
fn reads_a_vault_written_by_the_previous_cipher_release() {
    let tmp = TempDir::new("previous-cipher");
    let path = tmp.vault_path();
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::set_permissions(path.parent().unwrap(), PermissionsExt::from_mode(0o700)).unwrap();
    std::fs::write(&path, include_str!("fixtures/chacha20poly1305-0.10.json")).unwrap();
    std::fs::set_permissions(&path, PermissionsExt::from_mode(0o600)).unwrap();
    let vault = Vault::new(&path, &VaultKey::from_bytes(&[7; 32]).unwrap());
    assert_eq!(
        vault.get("p/u/c/1").unwrap().unwrap().as_str(),
        "rahasia é "
    );
}
