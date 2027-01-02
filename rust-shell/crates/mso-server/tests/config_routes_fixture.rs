use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};

use mso_server::config::{mso_home_from, package_version, ConfigError};
use mso_server::fixture::{materialize, FILES};
use mso_server::routes::{owner_of, Owner};

#[test]
fn mso_home_prefers_mso_home_then_home() {
    assert_eq!(
        mso_home_from(Some("/srv/mso-state"), Some("/home/someone")),
        Ok(PathBuf::from("/srv/mso-state"))
    );
    assert_eq!(
        mso_home_from(None, Some("/home/someone")),
        Ok(PathBuf::from("/home/someone/.mso"))
    );
    assert_eq!(
        mso_home_from(Some(""), Some("/home/someone")),
        Ok(PathBuf::from("/home/someone/.mso"))
    );
}

#[test]
fn mso_home_refuses_relative_or_missing_paths() {
    assert_eq!(
        mso_home_from(Some("state"), None),
        Err(ConfigError::RelativeHome(PathBuf::from("state")))
    );
    assert_eq!(mso_home_from(None, None), Err(ConfigError::NoHome));
    assert_eq!(mso_home_from(None, Some("")), Err(ConfigError::NoHome));
}

#[test]
fn version_comes_from_package_json() {
    let version = package_version();
    assert_ne!(version, "0.0.0");
    assert!(version.split('.').count() >= 3, "{version}");
}

#[test]
fn only_listed_routes_belong_to_rust() {
    assert_eq!(owner_of("/api/prefs"), Owner::Rust);
    assert_eq!(owner_of("/api/prefs/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/v1/features"), Owner::Rust);
    for path in [
        "/api/v1/features/ab/asset/entry",
        "/api/v1/stock/search",
        "/api/v1/sys/update/automation",
        "/api/auth/account",
        "/api/auth/devices",
    ] {
        assert_eq!(owner_of(path), Owner::Rust);
        assert_eq!(
            mso_shell_core::ownership::method_owner("POST", path),
            Owner::Bun
        );
    }
    assert_eq!(owner_of("/api/v1/features/ab/asset/"), Owner::Bun);
    assert_eq!(owner_of("/api/v1/stock/search/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/auth/devices/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/config"), Owner::Bun);
    assert_eq!(owner_of("/api/auth/account/icon"), Owner::Bun);
    assert_eq!(owner_of("/api/health"), Owner::Rust);
    assert_eq!(owner_of("/api/changelog"), Owner::Rust);
    assert_eq!(owner_of("/api/changelog/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/sw"), Owner::Rust);
    assert_eq!(
        owner_of("/api/integrations/mcp/client-metadata"),
        Owner::Rust
    );
    assert_eq!(owner_of("/api/integrations/mcp/callback"), Owner::Bun);
    assert_eq!(owner_of("/api/sw/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/health/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/v1/sys/stats"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/sys/processes"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/sys/stats/extra"), Owner::Bun);
    for path in [
        "/api/v1/sys/update",
        "/api/v1/sys/update/automation/extra",
        "/api/v1/sys/packages",
        "/api/v1/sys/services",
        "/api/v1/sys/services/logs",
        "/api/v1/projects/candidates",
    ] {
        assert_eq!(owner_of(path), Owner::Bun);
    }
    assert_eq!(owner_of("/api/v1/fs/read"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/fs/usage"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/fs/list"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/fs/search"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/fs/raw"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/apps"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/apps/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/v1/app-catalog"), Owner::Rust);
    assert_eq!(owner_of("/api/v1/app-catalog/extra"), Owner::Bun);
    assert_eq!(owner_of("/api/v1/fs/zip"), Owner::Bun);
    assert_eq!(owner_of("/api/v1/fs/write"), Owner::Bun);
    assert_eq!(owner_of("/mcp"), Owner::Bun);
}

fn scratch(name: &str) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("mso-{name}-{}-{nanos}", std::process::id()))
}

#[test]
fn fixture_values_are_synthetic() {
    for (path, contents) in FILES {
        let parsed: serde_json::Value = serde_json::from_str(contents).unwrap();
        assert!(parsed.is_object(), "{path}");
        assert!(
            contents.contains("fixture"),
            "{path} should say it is a fixture"
        );
    }
    let (_, infra) = FILES
        .iter()
        .find(|(path, _)| *path == "private/infra-providers.json")
        .unwrap();
    let parsed: serde_json::Value = serde_json::from_str(infra).unwrap();
    assert_eq!(parsed["version"], 2);
    let values = &parsed["users"]["fixture"]["connections"]["dokploy"]["default"]["values"];
    assert_eq!(values["apiKey"], "fixture-placeholder-not-a-key");
    assert!(values["apiUrl"]
        .as_str()
        .unwrap()
        .starts_with("http://127.0.0.1:"));
}

#[test]
fn fixture_home_is_written_with_owner_only_modes() {
    let home = scratch("fixture");
    materialize(&home).unwrap();
    let store = home.join(".mso/private/infra-providers.json");
    assert!(store.is_file());
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode =
            |path: &std::path::Path| std::fs::metadata(path).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode(&store), 0o600);
        assert_eq!(mode(&home.join(".mso")), 0o700);
        assert_eq!(mode(&home.join(".mso/private")), 0o700);
    }
    let again = materialize(&home).unwrap_err();
    assert_eq!(again.kind(), std::io::ErrorKind::AlreadyExists);
    std::fs::remove_dir_all(&home).unwrap();
}
