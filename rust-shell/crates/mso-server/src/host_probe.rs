//! Closed list of read-only host probes. Never accept client argv or run a shell.
//! Bound both pipes, drop stderr, and kill the child on cancellation or timeout.
use std::{io, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt},
    process::Command,
};

pub(super) enum Probe {
    Branch,
    Manager,
    Setsid,
    ServiceLoad,
    ServiceUser,
    ServiceRestart,
    TimerLoad,
    TimerEnabled,
    TimerActive,
    TimerNext,
}

const TIMER: &str = "mso-auto-update.timer";
const SERVICE: &str = "mso.service";
const LIMIT: usize = 1024 * 1024;

impl Probe {
    fn spec(&self) -> (&'static str, &'static [&'static str], u64) {
        match self {
            Self::Branch => ("git", &["branch", "--show-current"], 20),
            Self::Manager => ("systemctl", &["--user", "show-environment"], 10),
            Self::Setsid => ("setsid", &["--version"], 5),
            Self::ServiceLoad => (
                "systemctl",
                &["show", "-p", "LoadState", "--value", SERVICE],
                10,
            ),
            Self::ServiceUser => ("systemctl", &["show", "-p", "User", "--value", SERVICE], 10),
            Self::ServiceRestart => (
                "systemctl",
                &["show", "-p", "Restart", "--value", SERVICE],
                10,
            ),
            Self::TimerLoad => (
                "systemctl",
                &["--user", "show", "-p", "LoadState", "--value", TIMER],
                10,
            ),
            Self::TimerEnabled => ("systemctl", &["--user", "is-enabled", TIMER], 10),
            Self::TimerActive => ("systemctl", &["--user", "is-active", TIMER], 10),
            Self::TimerNext => (
                "systemctl",
                &[
                    "--user",
                    "show",
                    "-p",
                    "NextElapseUSecRealtime",
                    "--value",
                    TIMER,
                ],
                10,
            ),
        }
    }

    pub(super) async fn run(self) -> Option<String> {
        let (program, args, seconds) = self.spec();
        let mut cmd = Command::new(program);
        cmd.args(args).env_clear();
        for key in [
            "PATH",
            "HOME",
            "XDG_RUNTIME_DIR",
            "DBUS_SESSION_BUS_ADDRESS",
            "LANG",
            "LANGUAGE",
            "LC_ALL",
            "LC_TIME",
            "TZ",
            "SYSTEMD_COLORS",
            "SYSTEMD_URLIFY",
        ] {
            if let Some(value) = std::env::var_os(key) {
                cmd.env(key, value);
            }
        }
        cmd.env("GIT_OPTIONAL_LOCKS", "0");
        let keep = !matches!(self, Self::Manager | Self::Setsid);
        execute(cmd, Duration::from_secs(seconds), keep).await
    }
}

async fn drain(mut pipe: impl AsyncRead + Unpin, keep: bool) -> io::Result<Vec<u8>> {
    let mut total = 0;
    let mut out = Vec::new();
    let mut buf = [0; 4096];
    loop {
        let n = pipe.read(&mut buf).await?;
        if n == 0 {
            return Ok(out);
        }
        total += n;
        if total > LIMIT {
            return Err(io::Error::other("probe output exceeded limit"));
        }
        if keep {
            out.extend_from_slice(&buf[..n]);
        }
    }
}

async fn execute(mut cmd: Command, deadline: Duration, keep: bool) -> Option<String> {
    let mut child = cmd
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let stdout = child.stdout.take()?;
    let stderr = child.stderr.take()?;
    let result = tokio::time::timeout(deadline, async {
        tokio::try_join!(child.wait(), drain(stdout, keep), drain(stderr, false))
    })
    .await;
    match result {
        Ok(Ok((status, bytes, _))) if status.success() => Some(
            String::from_utf8_lossy(&bytes)
                .trim_matches(crate::reads::js_space)
                .to_owned(),
        ),
        _ => {
            let _ = child.kill().await;
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[tokio::test]
    async fn output_is_bounded_even_when_discarded() {
        assert!(drain(&b"private"[..], false).await.unwrap().is_empty());
        for keep in [true, false] {
            assert!(drain(tokio::io::repeat(1).take(LIMIT as u64), keep)
                .await
                .is_ok());
            assert!(drain(tokio::io::repeat(1), keep).await.is_err());
        }
    }

    #[tokio::test]
    async fn slow_or_missing_commands_are_unsuccessful() {
        let mut cmd = Command::new("/bin/sleep");
        cmd.env_clear().arg("5");
        let short = Duration::from_millis(30);
        let result = tokio::time::timeout(Duration::from_secs(2), execute(cmd, short, false)).await;
        assert_eq!(result.unwrap(), None);
        assert_eq!(
            execute(Command::new("/nonexistent/mso-probe"), short, true).await,
            None
        );
    }
}
