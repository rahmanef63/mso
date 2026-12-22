use std::path::{Path, PathBuf};

use mso_credential_policy::{is_credential_path, sandbox_masks, HostLayout, Mask, Profile};

fn temp_app_dir(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("mso-policy-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    for name in [
        ".env.local",
        ".env.example",
        ".env.local.bak-1",
        "package.json",
    ] {
        std::fs::write(dir.join(name), "placeholder").unwrap();
    }
    dir
}

fn layout(app: &Path) -> HostLayout {
    HostLayout::new("/home/u", app)
}

#[test]
fn owner_hides_mso_stores_and_app_env_files_only() {
    let app = temp_app_dir("owner");
    let masks = sandbox_masks(Profile::Owner, &layout(&app)).unwrap();
    let paths: Vec<&Path> = masks.iter().map(|m| m.path.as_path()).collect();
    assert!(paths.contains(&Path::new("/home/u/.mso")));
    assert!(paths.contains(&app.join(".env.local").as_path()));
    assert!(paths.contains(&app.join(".env.local.bak-1").as_path()));
    assert!(!paths.contains(&app.join(".env.example").as_path()));
    assert!(!paths.iter().any(|p| p.ends_with(".config/gh")));
    assert!(masks.iter().all(|m| m.mask == Mask::Hide));
    let _ = std::fs::remove_dir_all(app);
}

#[test]
fn agent_hides_tool_credentials_but_keeps_ssh_readable() {
    let app = temp_app_dir("agent");
    let masks = sandbox_masks(Profile::Agent, &layout(&app)).unwrap();
    let find = |p: &str| {
        masks
            .iter()
            .find(|m| m.path == Path::new(p))
            .map(|m| m.mask)
    };
    assert_eq!(find("/home/u/.mso"), Some(Mask::Hide));
    assert_eq!(find("/home/u/.config/gh"), Some(Mask::Hide));
    assert_eq!(find("/home/u/.codex"), Some(Mask::Hide));
    assert_eq!(find("/home/u/openbot-credentials"), Some(Mask::Hide));
    assert_eq!(find("/home/u/.cloudflared"), Some(Mask::Hide));
    assert_eq!(find("/home/u/.bashrc"), Some(Mask::Sanitize));
    assert_eq!(find("/home/u/.ssh"), None, "owner decision 2026-12-21");
    let _ = std::fs::remove_dir_all(app);
}

#[test]
fn masks_are_ordered_parents_first_without_duplicates() {
    let app = temp_app_dir("order");
    let mut lay = layout(&app);
    lay.extra_stores.push(PathBuf::from("/home/u/.mso"));
    let masks = sandbox_masks(Profile::Agent, &lay).unwrap();
    let depths: Vec<usize> = masks.iter().map(|m| m.path.components().count()).collect();
    assert!(depths.windows(2).all(|w| w[0] <= w[1]));
    assert_eq!(
        masks
            .iter()
            .filter(|m| m.path == Path::new("/home/u/.mso"))
            .count(),
        1
    );
    let _ = std::fs::remove_dir_all(app);
}

#[test]
fn credential_paths_match_path_credentials_ts() {
    let lay = HostLayout::new("/home/u", "/srv/mso");
    let denied = [
        "/home/u/.mso/private/infra-providers.json",
        "/home/u/.ssh/id_ed25519",
        "/home/u/.bashrc",
        "/home/u/projects/app/.env.production",
        "/home/u/projects/app/.npmrc",
        "/home/u/projects/app/.mcp.json.bak",
        "/home/u/projects/app/deploy/id_rsa",
        "/home/u/projects/app/certs/server.PEM",
        "/srv/mso/.env.local",
    ];
    for p in denied {
        assert!(is_credential_path(Path::new(p), &lay, false), "{p}");
    }
    let allowed = [
        "/home/u/projects/app/src/main.rs",
        "/home/u/projects/app/.env.example",
        "/home/u/projects/app/README.md",
    ];
    for p in allowed {
        assert!(!is_credential_path(Path::new(p), &lay, false), "{p}");
    }
}

#[test]
fn allow_sensitive_opens_home_files_but_not_mso_or_env() {
    let lay = HostLayout::new("/home/u", "/srv/mso");
    assert!(!is_credential_path(
        Path::new("/home/u/.bashrc"),
        &lay,
        true
    ));
    assert!(!is_credential_path(
        Path::new("/home/u/projects/id_rsa"),
        &lay,
        true
    ));
    assert!(is_credential_path(
        Path::new("/home/u/.mso/config.json"),
        &lay,
        true
    ));
    assert!(is_credential_path(
        Path::new("/srv/mso/.env.local"),
        &lay,
        true
    ));
    assert!(is_credential_path(
        Path::new("/home/u/x/key.pem"),
        &lay,
        true
    ));
}

#[test]
fn incomplete_app_listing_is_an_error_for_both_profiles() {
    let app = temp_app_dir("listing");
    for profile in [Profile::Owner, Profile::Agent] {
        assert!(sandbox_masks(profile, &layout(&app.join("package.json"))).is_err());
        assert!(sandbox_masks(profile, &layout(&app.join("missing"))).is_err());
    }
    std::fs::remove_dir_all(app).unwrap();
}

#[cfg(unix)]
#[test]
fn canonical_store_and_tool_targets_follow_the_same_policy_as_their_links() {
    use std::os::unix::fs::symlink;

    let home = temp_app_dir("aliases").canonicalize().unwrap();
    let mut lay = HostLayout::new(&home, &home);
    lay.extra_stores.push(home.join("relocated"));
    for (link, dir, always) in [
        (".mso", "state", true),
        ("relocated", "snapshots", true),
        (".codex", "tool", false),
        (".cloudflared", "cloud", false),
        ("openbot-credentials", "bot", false),
    ] {
        let target = home.join(dir);
        std::fs::create_dir(&target).unwrap();
        symlink(&target, home.join(link)).unwrap();
        for root in [target, home.join(link)] {
            let file = root.join("account.json");
            assert!(is_credential_path(&file, &lay, false));
            assert_eq!(is_credential_path(&file, &lay, true), always);
        }
    }
    assert!(!is_credential_path(&home.join("stateful"), &lay, false));
    std::fs::remove_dir_all(home).unwrap();
}

#[cfg(unix)]
#[test]
fn non_utf8_env_suffix_is_masked() {
    use std::os::unix::ffi::OsStrExt;

    let app = temp_app_dir("bytes");
    let file = app.join(std::ffi::OsStr::from_bytes(b".env.\xff"));
    std::fs::write(&file, "placeholder").unwrap();
    let lay = layout(&app);
    let masks = sandbox_masks(Profile::Owner, &lay).unwrap();
    assert!(masks.iter().any(|entry| entry.path == file));
    assert!(is_credential_path(&file, &lay, true));
    std::fs::remove_dir_all(app).unwrap();
}

/// While the TypeScript host still serves the FS API, both lists must name the same paths.
#[test]
fn sensitive_home_matches_the_typescript_list() {
    let source =
        Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../lib/host/path-credentials.ts");
    let text = std::fs::read_to_string(source).unwrap();
    let list = |name: &str| -> Vec<String> {
        let start = text.find(&format!("const {name} = [")).unwrap();
        let body = &text[start..];
        let body = &body[body.find('[').unwrap()..body.find(']').unwrap()];
        body.lines()
            .filter(|line| !line.trim_start().starts_with("//"))
            .flat_map(|line| line.split('"').skip(1).step_by(2).map(str::to_owned))
            .collect()
    };
    let mut typescript = list("SENSITIVE_HOME");
    let mut rust = mso_credential_policy::paths::SENSITIVE_HOME.to_vec();
    typescript.sort();
    rust.sort();
    assert_eq!(typescript, rust);
    let lay = HostLayout::new("/home/u", "/srv/mso");
    for key in list("PRIVATE_KEY_BASENAMES") {
        assert!(is_credential_path(
            &Path::new("/srv/x").join(key),
            &lay,
            false
        ));
    }
}
