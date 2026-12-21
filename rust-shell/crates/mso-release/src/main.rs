use std::process::ExitCode;

use mso_release::git::Repo;
use mso_release::installer::{self, Report};

const USAGE: &str = "usage: mso-release <command>
  check        verify scripts/install.sh pins an annotated vX.Y.Z tag on this history
               and that every pinned payload digest matches that tag's bytes
  pin <tag>    rewrite the release-pin block in scripts/install.sh for <tag>, then check";

fn print_report(report: &Report) {
    println!(
        "installer pinned to {} ({})",
        report.pin.tag, report.pin.commit
    );
    for ((key, file), digest) in mso_release::pin::PAYLOADS.iter().zip(&report.pin.digests) {
        println!("  {key:<14} scripts/{file:<18} {digest}");
    }
    println!("Installer bootstrap SHA-256: {}", report.bootstrap_sha256);
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let repo = match Repo::discover() {
        Ok(repo) => repo,
        Err(err) => {
            eprintln!("mso-release: {err}");
            return ExitCode::FAILURE;
        }
    };
    let result = match args
        .iter()
        .map(String::as_str)
        .collect::<Vec<_>>()
        .as_slice()
    {
        ["check"] => installer::check(&repo),
        ["pin", tag] => installer::pin_release(&repo, tag),
        _ => {
            eprintln!("{USAGE}");
            return ExitCode::from(2);
        }
    };
    match result {
        Ok(report) => {
            print_report(&report);
            ExitCode::SUCCESS
        }
        Err(err) => {
            eprintln!("mso-release: {err}");
            ExitCode::FAILURE
        }
    }
}
