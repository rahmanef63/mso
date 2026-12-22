#![cfg(unix)]
//! The native FS handlers must refuse what lib/host/path-credentials.ts refuses.
//! One test, because it sets `HOME` for the whole process.
use mso_shell_core::fs_jail::{
    compute_jailed_usage, list_jailed_dir, read_jailed_text, search_jailed_files, FsJailError,
};
use std::fs;

#[test]
fn native_fs_refuses_the_same_credentials_as_the_bun_host() {
    let home = std::env::temp_dir().join(format!("mso-jail-cred-{}", std::process::id()));
    let _ = fs::remove_dir_all(&home);
    let secret = [
        ".npmrc",
        ".netrc",
        ".bashrc",
        ".git-credentials",
        ".claude.json",
        ".codex/auth.json",
        ".config/gh/hosts.yml",
        ".docker/config.json",
        "vault/notes.txt",
        "projects/app/.mcp.json",
        "projects/app/.npmrc",
        "projects/app/id_ecdsa",
    ];
    let public = ["projects/app/main.rs", "projects/app/vault/readme.txt"];
    for file in secret.iter().chain(&public) {
        let path = home.join(file);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "placeholder").unwrap();
    }
    std::os::unix::fs::symlink(home.join(".codex"), home.join("projects/link")).unwrap();
    std::env::set_var("HOME", &home);

    for root in [home.clone(), home.join("projects")] {
        for file in secret.iter().chain(&public) {
            let Ok(rel) = home.join(file).strip_prefix(&root).map(|p| p.to_owned()) else {
                continue;
            };
            let got = read_jailed_text(&root, rel.to_str().unwrap(), 1024);
            if public.contains(file) {
                assert_eq!(got.as_deref(), Ok("placeholder"), "{file}");
            } else {
                assert_eq!(got, Err(FsJailError::SensitivePathDenied), "{file}");
            }
        }
    }
    assert!(read_jailed_text(&home, "projects/link/auth.json", 1024).is_err());

    let mut found = search_jailed_files(&home, "", 50).unwrap();
    found.sort();
    assert_eq!(found, public);
    let listed = list_jailed_dir(&home, "").unwrap();
    let names: Vec<&str> = listed.iter().map(|e| e.name.as_str()).collect();
    assert_eq!(names, [".config", "projects"]);
    assert_eq!(compute_jailed_usage(&home, "").unwrap().files, 2);
    let _ = fs::remove_dir_all(&home);
}
