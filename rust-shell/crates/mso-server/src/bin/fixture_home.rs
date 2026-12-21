//! `mso-fixture-home <empty-dir>`: write the synthetic `~/.mso` test home.
//!
//! Point Bun at it with `HOME=<dir>` and the Rust port with `MSO_HOME=<dir>/.mso`
//! when recording or replaying with rust-anything.

use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let Some(home) = std::env::args_os().nth(1).map(PathBuf::from) else {
        eprintln!("usage: mso-fixture-home <empty-directory>");
        return ExitCode::from(2);
    };
    if !home.is_absolute() {
        eprintln!("mso-fixture-home: use an absolute path");
        return ExitCode::from(2);
    }
    match mso_server::fixture::materialize(&home) {
        Ok(()) => {
            println!("HOME={}", home.display());
            println!("MSO_HOME={}", home.join(".mso").display());
            ExitCode::SUCCESS
        }
        Err(error) => {
            eprintln!("mso-fixture-home: {error}");
            ExitCode::FAILURE
        }
    }
}
