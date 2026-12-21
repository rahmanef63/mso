//! One-shot update finalizer. Only the CLI updater can opt in a checkout.
//! The release must be the replacement for the unit serving the inventoried port.
//! The outer update lock remains held through the subsequent native health check.
use std::env;
use std::fs;
use std::io;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const UNIT: &str = "mso-shell-host.service";
const IMAGE: &str = "rust-shell/target/release/mso-shell-host";

fn require(ok: bool) -> io::Result<()> {
    if ok {
        Ok(())
    } else {
        Err(io::Error::other("Rust update identity mismatch"))
    }
}

fn systemctl(args: &[&str]) -> io::Result<String> {
    let out = Command::new("/usr/bin/timeout")
        .args([
            "--kill-after=2s",
            "30s",
            "/usr/bin/systemctl",
            "--user",
            "--no-pager",
        ])
        .args(args)
        .arg(UNIT)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()?;
    require(out.status.success())?;
    String::from_utf8(out.stdout).map_err(io::Error::other)
}

fn unit_pid(properties: &str, root: &Path) -> io::Result<u32> {
    let get = |key: &str| {
        properties
            .lines()
            .filter_map(|line| line.split_once('='))
            .find(|(k, _)| *k == key)
            .map(|(_, value)| value)
    };
    require(
        get("Id") == Some(UNIT)
            && get("ActiveState") == Some("active")
            && get("NeedDaemonReload") == Some("no")
            && get("WorkingDirectory").map(Path::new) == Some(root),
    )?;
    let exec = get("ExecStart")
        .and_then(|s| s.strip_prefix("{ path="))
        .and_then(|s| s.split_once(" ; "))
        .map(|(exe, _)| Path::new(exe));
    require(exec == Some(root.join(IMAGE).as_path()))?;
    get("MainPID")
        .and_then(|v| v.parse().ok())
        .filter(|&pid| pid > 1)
        .ok_or_else(|| io::Error::other("No active Rust supervisor"))
}

fn supervisor(root: &Path) -> io::Result<u32> {
    unit_pid(
        &systemctl(&[
            "show",
            "--property=Id,ActiveState,NeedDaemonReload,WorkingDirectory,MainPID,ExecStart",
        ])?,
        root,
    )
}

// The port was captured from the checkout before the build. A matching process
// name or a successful HTTP response alone never authorizes a restart.
fn owns_listener(dir: &Path, port: u16) -> io::Result<bool> {
    let local = format!("0100007F:{port:04X}");
    let table = fs::read_to_string(dir.join("net/tcp"))?;
    let mut sockets = table.lines().filter_map(|row| {
        let mut fields = row.split_ascii_whitespace();
        if fields.nth(1)? != local || fields.nth(1)? != "0A" {
            return None;
        }
        fields.nth(5)?.parse::<u64>().ok().filter(|ino| *ino != 0)
    });
    let Some(ino) = sockets.next() else {
        return Ok(false);
    };
    require(sockets.next().is_none())?;
    let socket = PathBuf::from(format!("socket:[{ino}]"));
    for fd in fs::read_dir(dir.join("fd"))? {
        match fs::read_link(fd?.path()) {
            Ok(link) if link == socket => return Ok(true),
            Ok(_) => (),
            Err(err) if err.kind() == io::ErrorKind::NotFound => (),
            Err(err) => return Err(err),
        }
    }
    Ok(false)
}

fn image(path: &Path, uid: u32) -> io::Result<(u64, u64)> {
    let stat = fs::metadata(path)?;
    require(stat.is_file() && stat.uid() == uid && stat.mode() & 0o022 == 0)?;
    Ok((stat.dev(), stat.ino()))
}

fn replacement(root: &Path, dir: &Path, port: u16, uid: u32) -> io::Result<bool> {
    let release = root.join(IMAGE);
    require(
        release.canonicalize()? == release
            && fs::metadata(dir)?.uid() == uid
            && fs::read_link(dir.join("cwd"))? == root,
    )?;
    let current = image(&release, uid)?;
    let old = dir.join("exe");
    require(owns_listener(dir, port)?)?;
    if image(&old, uid)? == current {
        require(fs::read_link(old)? == release)?;
        return Ok(false);
    }
    let mut removed = release.into_os_string();
    removed.push(" (deleted)");
    require(fs::read_link(old)? == Path::new(&removed))?;
    Ok(true)
}

fn verify_build(root: &Path) -> io::Result<()> {
    let sha =
        mso_shell_core::build_sha().ok_or_else(|| io::Error::other("Missing native revision"))?;
    let uid = fs::metadata("/proc/self")?.uid();
    let out = Command::new("git")
        .args(["rev-parse", "--verify", "HEAD"])
        .current_dir(root)
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()?;
    require(
        out.status.success()
            && out.stdout.strip_suffix(b"\n") == Some(sha.as_bytes())
            && env::current_exe()? == root.join(IMAGE),
    )?;
    require(image(Path::new("/proc/self/exe"), uid)? == image(&root.join(IMAGE), uid)?)
}

fn start_ticks(stat: &str) -> io::Result<u64> {
    stat.rsplit_once(") ")
        .and_then(|(_, rest)| rest.split_ascii_whitespace().nth(19))
        .and_then(|ticks| ticks.parse().ok())
        .filter(|&ticks| ticks > 0)
        .ok_or_else(|| io::Error::other("Unknown process start time"))
}

fn snapshot(root: &Path, port: u16) -> io::Result<(String, bool)> {
    let pid = supervisor(root)?;
    let dir = PathBuf::from(format!("/proc/{pid}"));
    let ticks = start_ticks(&fs::read_to_string(dir.join("stat"))?)?;
    let uid = fs::metadata("/proc/self")?.uid();
    let replaced = replacement(root, &dir, port, uid)?;
    Ok((format!("{port}:{pid}:{ticks}"), replaced))
}

fn finish(
    expected: &str,
    before: (String, bool),
    verify: impl FnOnce() -> io::Result<()>,
    again: impl FnOnce() -> io::Result<(String, bool)>,
    restart: impl FnOnce() -> io::Result<()>,
) -> io::Result<()> {
    require(before.0 == expected)?;
    if before.1 {
        require(again()? == before)?;
    }
    // A new build can land while the supervisor is queried. Confirm the
    // candidate is still this executable immediately before dispatch.
    verify()?;
    if before.1 {
        restart()?;
    }
    Ok(())
}

pub fn run(action: &str, input: &str) -> io::Result<()> {
    let root = env::current_dir()?.canonicalize()?;
    let port = input
        .split(':')
        .next()
        .and_then(|s| s.parse::<u16>().ok())
        .filter(|p| *p != 0)
        .ok_or_else(|| io::Error::other("Invalid Rust port"))?;
    let (token, replaced) = snapshot(&root, port)?;
    if action == "--prepare-update-restart" {
        require(input == port.to_string())?;
        println!("{token}");
        return Ok(());
    }
    require(action == "--finish-update-restart")?;
    finish(
        input,
        (token, replaced),
        || verify_build(&root),
        || snapshot(&root, port),
        || {
            // try-restart will not start an independently stopped service.
            systemctl(&["try-restart"])?;
            eprintln!("Requested restart of the replaced Rust shell. Checking native health.");
            Ok(())
        },
    )
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;

    #[test]
    fn requires_active_exact_unit_checkout_and_command() {
        let root = Path::new("/opt/mso");
        let fields = format!("Id={UNIT}\nActiveState=active\nNeedDaemonReload=no\nWorkingDirectory=/opt/mso\nMainPID=42\nExecStart={{ path=/opt/mso/{IMAGE} ; argv[]=ignored }}\n");
        assert_eq!(unit_pid(&fields, root).unwrap(), 42);
        for (from, to) in [
            (UNIT, "foreign.service"),
            ("=active", "=inactive"),
            ("=no", "=yes"),
            ("MainPID=42", "MainPID=0"),
            ("WorkingDirectory=/opt/mso", "WorkingDirectory=/opt/other"),
            ("path=/opt/mso/", "path=/opt/other/"),
        ] {
            assert!(unit_pid(&fields.replace(from, to), root).is_err());
        }
    }

    #[test]
    fn checks_the_kernel_socket_not_a_claimed_port() {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        assert!(owns_listener(Path::new("/proc/self"), port).unwrap());
        assert!(!owns_listener(Path::new("/proc/self"), 0).unwrap());
    }

    #[test]
    fn handles_spaces_and_parentheses_in_process_names() {
        let stat = format!("42 (a ) b) S {}1234 99", "0 ".repeat(18));
        assert_eq!(start_ticks(&stat).unwrap(), 1234);
        assert!(start_ticks("42 (host) S 1").is_err());
    }

    #[test]
    fn refuses_changed_process_listener_or_checkout() {
        let id = "4174:42:837";
        let old = || (id.to_string(), true);
        let deny = || -> io::Result<()> { panic!("must not restart") };
        for other in ["4175:42:837", "4174:43:837", "4174:42:838"] {
            let changed = || Ok((other.to_string(), true));
            assert!(finish(other, old(), || Ok(()), changed, deny).is_err());
            assert!(finish(id, old(), || Ok(()), changed, deny).is_err());
        }
        assert!(finish(id, old(), || require(false), || Ok(old()), deny).is_err());
        assert!(finish(id, old(), || Ok(()), || Ok((id.to_string(), false)), deny).is_err());
        finish(id, (id.to_string(), false), || Ok(()), || panic!(), deny).unwrap();
    }

    #[test]
    fn revalidates_the_candidate_after_the_last_process_read() {
        let id = "4174:42:837";
        let current = std::cell::Cell::new(true);
        let snapshot = || (id.to_string(), true);
        assert!(finish(
            id,
            snapshot(),
            || require(current.get()),
            || {
                current.set(false);
                Ok(snapshot())
            },
            || panic!("replacement changed during verification")
        )
        .is_err());
    }

    #[test]
    fn restarts_only_for_replacement_and_propagates_failure() {
        let id = "4174:42:837";
        let old = || (id.to_string(), true);
        let mut calls = 0;
        for succeeds in [true, false] {
            let result = finish(
                id,
                old(),
                || Ok(()),
                || Ok(old()),
                || {
                    calls += 1;
                    require(succeeds)
                },
            );
            assert_eq!(result.is_ok(), succeeds);
        }
        assert_eq!(calls, 2);
    }
}
