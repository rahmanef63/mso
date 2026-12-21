//! `check` and `pin` for the public installer bootstrap (`scripts/install.sh`).
//!
//! Invariant enforced in CI: the bootstrap installs one annotated `vX.Y.Z` tag that
//! is already on the checked-out history, fetches every payload from that exact
//! commit, and pins each payload's SHA-256. Nothing it runs comes from `main`.

use crate::git::Repo;
use crate::pin::{self, Pin, PAYLOADS};
use crate::sha256::hex_digest;

pub const BOOTSTRAP: &str = "scripts/install.sh";
const CORE_EOF: &str = "# MSO_INSTALLER_CORE_EOF";
const CORE_MIN_BYTES: usize = 20_000;
const RELEASE_RAW_BASE: &str =
    "https://raw.githubusercontent.com/rahmanef63/mso/$RELEASE_COMMIT/scripts";
const MOVING_BRANCH_URL: &str = "rahmanef63/mso/main/";

#[derive(Debug)]
pub struct Report {
    pub pin: Pin,
    pub bootstrap_sha256: String,
}

fn read_bootstrap(repo: &Repo) -> Result<String, String> {
    let path = repo.root().join(BOOTSTRAP);
    std::fs::read_to_string(&path)
        .map_err(|err| format!("could not read {}: {err}", path.display()))
}

fn resolve_release(repo: &Repo, tag: &str) -> Result<String, String> {
    if !pin::valid_tag(tag) {
        return Err(format!("{tag:?} is not a vX.Y.Z release tag"));
    }
    repo.require_annotated_tag(tag)?;
    let commit = repo.tag_commit(tag)?;
    if !repo.is_ancestor_of_head(&commit) {
        return Err(format!(
            "{tag} ({commit}) is not in the checked-out history; release from main"
        ));
    }
    Ok(commit)
}

fn payload_digests(repo: &Repo, commit: &str) -> Result<Vec<String>, String> {
    let mut digests = Vec::new();
    for (key, file) in PAYLOADS {
        let bytes = repo.blob(commit, &format!("scripts/{file}"))?;
        if key == "CORE_SHA256" {
            let text = String::from_utf8_lossy(&bytes);
            if bytes.len() < CORE_MIN_BYTES || text.trim_end().lines().last() != Some(CORE_EOF) {
                return Err(format!(
                    "install-core.sh at {commit} fails the bootstrap size/EOF guards"
                ));
            }
        }
        digests.push(hex_digest(&bytes));
    }
    Ok(digests)
}

fn check_wiring(bootstrap: &str) -> Result<(), String> {
    if !bootstrap.contains(RELEASE_RAW_BASE) {
        return Err(format!(
            "{BOOTSTRAP} must download payloads from {RELEASE_RAW_BASE}"
        ));
    }
    if bootstrap.contains(MOVING_BRANCH_URL) {
        return Err(format!(
            "{BOOTSTRAP} still references the moving main branch"
        ));
    }
    for required in [
        "export MSO_REF=\"${MSO_REF:-$RELEASE_COMMIT}\"",
        "MSO_TERMUX_REF=\"${MSO_TERMUX_REF:-$MSO_REF}\"",
        r#"export MSO_INSTALL_URL="file://$tmp/run""#,
        "sha256sum -c -",
        r#"platform macos "$MACOS_SHA256""#,
    ] {
        if !bootstrap.contains(required) {
            return Err(format!(
                "{BOOTSTRAP} must hand the pinned commit to the installer: {required}"
            ));
        }
    }
    Ok(())
}

pub fn check(repo: &Repo) -> Result<Report, String> {
    let bootstrap = read_bootstrap(repo)?;
    check_wiring(&bootstrap)?;
    let pin = pin::parse(&bootstrap)?;
    let commit = resolve_release(repo, &pin.tag)?;
    if commit != pin.commit {
        return Err(format!(
            "RELEASE_COMMIT {} does not match {} ({commit})",
            pin.commit, pin.tag
        ));
    }
    let actual = payload_digests(repo, &commit)?;
    for (((key, file), want), got) in PAYLOADS.iter().zip(&pin.digests).zip(&actual) {
        if want != got {
            return Err(format!(
                "{key} pins {want} but scripts/{file} at {} is {got}",
                pin.tag
            ));
        }
    }
    Ok(Report {
        pin,
        bootstrap_sha256: hex_digest(bootstrap.as_bytes()),
    })
}

pub fn pin_release(repo: &Repo, tag: &str) -> Result<Report, String> {
    let commit = resolve_release(repo, tag)?;
    let digests = payload_digests(repo, &commit)?;
    let bootstrap = read_bootstrap(repo)?;
    let updated = pin::replace_block(
        &bootstrap,
        &Pin {
            tag: tag.to_string(),
            commit,
            digests,
        },
    )?;
    let path = repo.root().join(BOOTSTRAP);
    std::fs::write(&path, updated)
        .map_err(|err| format!("could not write {}: {err}", path.display()))?;
    check(repo)
}
