use std::path::Path;
use std::process::Command;

fn git(root: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .current_dir(root)
        .args(args)
        .output()
        .ok()?;
    output.status.success().then_some(())?;
    Some(String::from_utf8(output.stdout).ok()?.trim().to_owned())
}

fn revision(root: &Path) -> Option<String> {
    // Archive builds must not inherit a containing repository's identity.
    if !root.join(".git").exists() {
        return None;
    }
    let watch = |name: &str| {
        let file = git(root, &["rev-parse", "--git-path", name])?;
        let path = root.join(file);
        println!("cargo:rerun-if-changed={}", path.display());
        Some(())
    };
    watch("HEAD")?;
    if let Some(branch) = git(root, &["symbolic-ref", "--quiet", "HEAD"]) {
        // The branch ref can live outside the worktree. Cargo also rechecks a
        // missing loose ref on a packed checkout.
        watch(&branch)?;
    }
    let sha = git(root, &["rev-parse", "--verify", "HEAD"])?;
    (sha.len() == 40 && sha.bytes().all(|b| b.is_ascii_hexdigit())).then_some(sha)
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    let root = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let json = revision(&root).map_or_else(|| "null".to_owned(), |sha| format!("\"{sha}\""));
    println!("cargo:rustc-env=MSO_RUST_BUILD_SHA_JSON={json}");
}
