use std::{io, path::Path, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
};

struct Manager {
    name: &'static str,
    args: &'static [&'static str],
    accepted: i32,
}

const MANAGERS: &[Manager] = &[
    Manager {
        name: "apt",
        args: &["list", "--upgradable"],
        accepted: 0,
    },
    Manager {
        name: "dnf",
        args: &["-q", "check-update", "--cacheonly"],
        accepted: 100,
    },
    Manager {
        name: "yum",
        args: &["-q", "check-update", "-C"],
        accepted: 100,
    },
    Manager {
        name: "pacman",
        args: &["-Qu"],
        accepted: 1,
    },
    Manager {
        name: "zypper",
        args: &["--no-refresh", "--non-interactive", "list-updates"],
        accepted: 100,
    },
];

fn select() -> Option<(&'static Manager, String)> {
    let forced = std::env::var("MSO_PACKAGE_MANAGER").unwrap_or_default();
    let known = MANAGERS.iter().any(|m| m.name == forced);
    for m in MANAGERS {
        if known && m.name != forced {
            continue;
        }
        let key = format!("MSO_{}_BIN", m.name.to_ascii_uppercase());
        if let Ok(bin) = std::env::var(key) {
            if !bin.is_empty() {
                return Some((m, bin));
            }
        }
        for dir in ["/usr/bin", "/bin"] {
            let bin = format!("{dir}/{}", m.name);
            if Path::new(&bin).exists() {
                return Some((m, bin));
            }
        }
    }
    None
}

async fn capture(pipe: impl AsyncRead + Unpin, label: &str) -> io::Result<String> {
    const LIMIT: u64 = 1024 * 1024;
    let mut buf = Vec::new();
    pipe.take(LIMIT + 1).read_to_end(&mut buf).await?;
    if buf.len() as u64 > LIMIT {
        return Err(io::Error::other(format!(
            "{label} maxBuffer length exceeded"
        )));
    }
    Ok(String::from_utf8_lossy(&buf).into_owned())
}

// The parent supplies the same scrubbed childEnv() as Bun's package probe.
// Manager and executable selection are server configuration, never request data.
async fn run(m: &Manager, bin: &str) -> Result<String, String> {
    let mut child = Command::new(bin)
        .args(m.args)
        .env("LC_ALL", "C")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| match e.kind() {
            io::ErrorKind::NotFound => {
                format!("ENOENT: no such file or directory, posix_spawn '{bin}'")
            }
            io::ErrorKind::PermissionDenied => {
                format!("EACCES: permission denied, posix_spawn '{bin}'")
            }
            _ => "Package update check failed".into(),
        })?;
    let stdout = child.stdout.take().ok_or("Package update check failed")?;
    let stderr = child.stderr.take().ok_or("Package update check failed")?;
    let failed = || format!("Command failed: {bin} {}", m.args.join(" "));
    let result = tokio::time::timeout(Duration::from_secs(20), async {
        tokio::try_join!(
            child.wait(),
            capture(stdout, "stdout"),
            capture(stderr, "stderr")
        )
    })
    .await;
    match result {
        Ok(Ok((status, out, _))) if status.success() || status.code() == Some(m.accepted) => {
            Ok(out)
        }
        Ok(Ok((_, _, err))) => Err(if err.is_empty() { failed() } else { err }),
        Ok(Err(e)) => {
            let _ = child.kill().await;
            Err(e.to_string())
        }
        Err(_) => {
            let _ = child.kill().await;
            Err(failed())
        }
    }
}

pub(super) async fn inspect() -> (Option<&'static str>, Result<String, String>) {
    let Some((m, bin)) = select() else {
        return (None, Err("No supported package manager found".into()));
    };
    (Some(m.name), run(m, &bin).await)
}
