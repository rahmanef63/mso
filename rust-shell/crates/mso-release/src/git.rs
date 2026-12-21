//! Read-only Git queries. Every call is argv (never a shell string) and every
//! ref it receives has already passed the `pin` grammar checks.

use std::path::{Path, PathBuf};
use std::process::Command;

pub struct Repo {
    root: PathBuf,
}

impl Repo {
    pub fn at(root: &Path) -> Self {
        Repo {
            root: root.to_path_buf(),
        }
    }

    /// Repository that contains the current directory.
    pub fn discover() -> Result<Self, String> {
        let out = run(Path::new("."), &["rev-parse", "--show-toplevel"])?;
        let root =
            String::from_utf8(out).map_err(|_| "repository path is not UTF-8".to_string())?;
        Ok(Repo {
            root: PathBuf::from(root.trim_end()),
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn git(&self, args: &[&str]) -> Result<Vec<u8>, String> {
        run(&self.root, args)
    }

    /// The pin must name an annotated tag: a lightweight tag carries no release record.
    pub fn require_annotated_tag(&self, tag: &str) -> Result<(), String> {
        let kind = self.git(&["cat-file", "-t", &format!("refs/tags/{tag}")])?;
        match String::from_utf8_lossy(&kind).trim() {
            "tag" => Ok(()),
            other => Err(format!("{tag} is a {other}, not an annotated release tag")),
        }
    }

    pub fn tag_commit(&self, tag: &str) -> Result<String, String> {
        let out = self.git(&[
            "rev-parse",
            "--verify",
            &format!("refs/tags/{tag}^{{commit}}"),
        ])?;
        Ok(String::from_utf8_lossy(&out).trim().to_string())
    }

    pub fn is_ancestor_of_head(&self, commit: &str) -> bool {
        Command::new("git")
            .current_dir(&self.root)
            .args(["merge-base", "--is-ancestor", commit, "HEAD"])
            .status()
            .map(|status| status.success())
            .unwrap_or(false)
    }

    /// Exact blob bytes at `commit:path` (no textconv, no filters).
    pub fn blob(&self, commit: &str, path: &str) -> Result<Vec<u8>, String> {
        self.git(&["cat-file", "blob", &format!("{commit}:{path}")])
    }
}

fn run(dir: &Path, args: &[&str]) -> Result<Vec<u8>, String> {
    let out = Command::new("git")
        .current_dir(dir)
        .args(args)
        .output()
        .map_err(|err| format!("could not run git: {err}"))?;
    if out.status.success() {
        Ok(out.stdout)
    } else {
        let stderr = String::from_utf8_lossy(&out.stderr);
        Err(format!("git {} failed: {}", args.join(" "), stderr.trim()))
    }
}
