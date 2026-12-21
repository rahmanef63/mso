//! End-to-end: a throwaway Git repo, a real annotated tag, `pin` then `check`.

use std::path::{Path, PathBuf};
use std::process::Command;

use mso_release::git::Repo;
use mso_release::installer;

const BOOTSTRAP: &str = r#"#!/usr/bin/env bash
# BEGIN release pin (test)
RELEASE_TAG="v0.0.1"
RELEASE_COMMIT="0000000000000000000000000000000000000000"
CORE_SHA256="0000000000000000000000000000000000000000000000000000000000000000"
MACOS_SHA256="0000000000000000000000000000000000000000000000000000000000000000"
TERMUX_SHA256="0000000000000000000000000000000000000000000000000000000000000000"
# END release pin
RAW_BASE="${MSO_INSTALL_RAW_BASE:-https://raw.githubusercontent.com/rahmanef63/mso/$RELEASE_COMMIT/scripts}"
export MSO_TERMUX_REF="${MSO_TERMUX_REF:-$MSO_REF}"
export MSO_REF="${MSO_REF:-$RELEASE_COMMIT}"
export MSO_INSTALL_URL="file://$tmp/run"
sha256sum -c -
platform macos "$MACOS_SHA256"
"#;

struct Fixture {
    dir: PathBuf,
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn git(dir: &Path, args: &[&str]) {
    let status = Command::new("git")
        .current_dir(dir)
        .args(args)
        .status()
        .expect("git runs");
    assert!(status.success(), "git {args:?}");
}

fn write(dir: &Path, rel: &str, body: &str) {
    let path = dir.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(path, body).unwrap();
}

fn fixture(name: &str) -> Fixture {
    let dir = std::env::temp_dir().join(format!("mso-release-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    git(&dir, &["init", "-q", "-b", "main"]);
    git(&dir, &["config", "user.name", "fixture"]);
    git(&dir, &["config", "user.email", "fixture@example.test"]);
    git(&dir, &["config", "tag.gpgSign", "false"]);
    git(&dir, &["config", "commit.gpgSign", "false"]);
    let core = format!(
        "#!/usr/bin/env bash\n{}\n# MSO_INSTALLER_CORE_EOF\n",
        "# pad\n".repeat(4000)
    );
    write(&dir, "scripts/install-core.sh", &core);
    write(
        &dir,
        "scripts/install-macos.sh",
        "#!/usr/bin/env bash\necho mac\n",
    );
    write(
        &dir,
        "scripts/install-termux.sh",
        "#!/usr/bin/env bash\necho termux\n",
    );
    write(&dir, "scripts/install.sh", BOOTSTRAP);
    git(&dir, &["add", "-A"]);
    git(&dir, &["commit", "-qm", "release"]);
    git(&dir, &["tag", "-a", "v1.2.3", "-m", "release v1.2.3"]);
    git(&dir, &["tag", "v1.2.4"]); // lightweight: must be refused
    Fixture { dir }
}

fn commit_main_change(dir: &Path) {
    write(
        dir,
        "scripts/install-core.sh",
        "#!/usr/bin/env bash\necho unreleased\n# MSO_INSTALLER_CORE_EOF\n",
    );
    git(dir, &["commit", "-qam", "unreleased main change"]);
}

#[test]
fn pins_a_release_and_ignores_later_main_changes() {
    let fx = fixture("pin");
    let repo = Repo::at(&fx.dir);
    assert!(
        installer::check(&repo).is_err(),
        "placeholder pin must not pass"
    );
    let report = installer::pin_release(&repo, "v1.2.3").expect("pin succeeds");
    assert_eq!(report.pin.tag, "v1.2.3");
    git(&fx.dir, &["add", "scripts/install.sh"]);
    git(&fx.dir, &["commit", "-qm", "pin installer"]);
    commit_main_change(&fx.dir);
    // main moved after the release; the pin still verifies against the tag bytes.
    assert!(installer::check(&repo).is_ok());
}

#[test]
fn refuses_tampered_digests_and_wrong_tags() {
    let fx = fixture("refuse");
    let repo = Repo::at(&fx.dir);
    installer::pin_release(&repo, "v1.2.3").unwrap();
    let path = fx.dir.join("scripts/install.sh");
    let pinned = std::fs::read_to_string(&path).unwrap();
    let report = installer::check(&repo).unwrap();

    let tampered = pinned.replace(&report.pin.digests[1], &"f".repeat(64));
    std::fs::write(&path, tampered).unwrap();
    assert!(installer::check(&repo)
        .unwrap_err()
        .contains("MACOS_SHA256"));

    let unbound = pinned.replace("file://$tmp/run", "https://example.org/moving");
    std::fs::write(&path, unbound).unwrap();
    assert!(installer::check(&repo).is_err());

    let moving = pinned.replace("/mso/$RELEASE_COMMIT/scripts", "/mso/main/scripts");
    std::fs::write(&path, moving).unwrap();
    assert!(installer::check(&repo).is_err());

    std::fs::write(&path, &pinned).unwrap();
    assert!(installer::pin_release(&repo, "v1.2.4")
        .unwrap_err()
        .contains("not an annotated"));
    assert!(installer::pin_release(&repo, "main").is_err());
    assert!(installer::pin_release(&repo, "v9.9.9").is_err());
}
