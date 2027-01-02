//! `lib/artcraft/memory-budget.ts`: RAM measurement and the cgroup v2 probe.
//! Child commands are a fixed list with a scrubbed environment and bounds.

use crate::ordered_json::Json;
use std::{
    collections::HashMap,
    path::{Component, Path, PathBuf},
    process::Stdio,
    sync::{
        atomic::{AtomicUsize, Ordering},
        Arc, Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::{io::AsyncReadExt, process::Command};

pub const COMBINED_RAM_CAP_MIB: f64 = 2048.0;
pub const WORKER_HARD_CAP_MIB: f64 = 700.0;
pub const OS_RESERVE_MIB: f64 = 256.0;
pub const MIN_WORKER_FLOOR_MIB: f64 = 128.0;
const PROBE_TTL: Duration = Duration::from_secs(30);
const MAX_OUTPUT: usize = 4 * 1024 * 1024;
const CGROUP_ROOT: &str = "/sys/fs/cgroup";

#[derive(Clone, Debug)]
pub struct MemoryMeasurement {
    pub timestamp: String,
    pub combined_cap_mib: f64,
    pub worker_max_cap_mib: f64,
    pub host_total_mib: f64,
    pub host_available_mib: f64,
    pub os_reserve_mib: f64,
    pub mso_baseline_rss_mib: f64,
    pub cgroup_current_mib: Option<f64>,
    pub cgroup_max_mib: Option<f64>,
    pub cgroup_headroom_mib: Option<f64>,
    pub available_worker_mib: f64,
    pub hard_limit_mechanism: &'static str,
    pub hard_limit_available: bool,
    pub idle_artcraft_pids: Vec<u64>,
    pub admissible: bool,
    pub block_reason: Option<String>,
}

impl MemoryMeasurement {
    pub fn to_json(&self) -> Json {
        let number = |value: f64| Json::Number(value);
        let optional = |value: Option<f64>| value.map_or(Json::Null, Json::Number);
        let mut pairs = vec![
            ("timestamp", Json::string(&self.timestamp)),
            ("combinedCapMiB", number(self.combined_cap_mib)),
            ("workerMaxCapMiB", number(self.worker_max_cap_mib)),
            ("hostTotalMiB", number(self.host_total_mib)),
            ("hostAvailableMiB", number(self.host_available_mib)),
            ("osReserveMiB", number(self.os_reserve_mib)),
            ("msoBaselineRssMiB", number(self.mso_baseline_rss_mib)),
            ("cgroupCurrentMiB", optional(self.cgroup_current_mib)),
            ("cgroupMaxMiB", optional(self.cgroup_max_mib)),
            ("cgroupHeadroomMiB", optional(self.cgroup_headroom_mib)),
            ("availableWorkerMiB", number(self.available_worker_mib)),
            (
                "hardLimitMechanism",
                Json::string(self.hard_limit_mechanism),
            ),
            ("hardLimitAvailable", Json::Bool(self.hard_limit_available)),
            (
                "idleArtcraftPids",
                Json::Array(
                    self.idle_artcraft_pids
                        .iter()
                        .map(|pid| Json::Number(*pid as f64))
                        .collect(),
                ),
            ),
            ("admissible", Json::Bool(self.admissible)),
        ];
        if let Some(reason) = &self.block_reason {
            pairs.push(("blockReason", Json::string(reason)));
        }
        Json::object(pairs)
    }
}

fn round_mib(value: f64) -> f64 {
    (value * 1000.0).round() / 1000.0
}

fn trim_js(value: &str) -> &str {
    value.trim_matches(crate::reads::js_space)
}

fn read_trimmed(path: &str) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let text = String::from_utf8_lossy(&bytes);
    Some(trim_js(&text).to_owned())
}

fn proc_kib(text: &str, name: &str) -> Option<f64> {
    let prefix = format!("{name}:");
    for line in text.split('\n') {
        let rest = match line.strip_prefix(&prefix) {
            Some(rest) => rest,
            None => continue,
        };
        let after_colon = trim_start_js(rest);
        if after_colon.len() == rest.len() {
            continue;
        }
        let digits_len = after_colon.bytes().take_while(u8::is_ascii_digit).count();
        if digits_len == 0 {
            continue;
        }
        let digits = &after_colon[..digits_len];
        let tail = &after_colon[digits_len..];
        let unit = trim_start_js(tail);
        if unit == "kB" && unit.len() < tail.len() {
            return digits.parse::<f64>().ok();
        }
    }
    None
}

fn trim_start_js(value: &str) -> &str {
    value.trim_start_matches(crate::reads::js_space)
}

fn read_host_memory() -> (f64, f64) {
    let text = read_trimmed("/proc/meminfo").unwrap_or_default();
    let total_kb = proc_kib(&text, "MemTotal").unwrap_or(0.0);
    let available_kb = proc_kib(&text, "MemAvailable").unwrap_or(0.0);
    (
        round_mib(total_kb / 1024.0),
        round_mib(available_kb / 1024.0),
    )
}

fn normalize_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::from("/");
    for component in path.components() {
        match component {
            Component::RootDir => out = PathBuf::from("/"),
            Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(name) => out.push(name),
            Component::Prefix(_) => {}
        }
    }
    out
}

fn read_cgroup_v2() -> (Option<f64>, Option<f64>) {
    let Some(text) = read_trimmed("/proc/self/cgroup") else {
        return (None, None);
    };
    let Some(line) = text.lines().find(|line| line.starts_with("0::")) else {
        return (None, None);
    };
    let rel = trim_js(&line[3..]);
    let joined = Path::new(CGROUP_ROOT).join(rel.trim_start_matches('/'));
    let mut dir = normalize_path(&joined);
    if !dir.to_string_lossy().starts_with(CGROUP_ROOT) {
        dir = PathBuf::from(CGROUP_ROOT);
    }
    let mut current_mib = None;
    if let Some(raw) = read_trimmed(&dir.join("memory.current").to_string_lossy()) {
        if let Ok(value) = raw.parse::<f64>() {
            if value.is_finite() {
                current_mib = Some(round_mib(value / (1024.0 * 1024.0)));
            }
        }
    }
    let mut max_mib: Option<f64> = None;
    loop {
        if let Some(raw) = read_trimmed(&dir.join("memory.max").to_string_lossy()) {
            if raw != "max" {
                if let Ok(value) = raw.parse::<f64>() {
                    if value.is_finite() {
                        let mib = value / (1024.0 * 1024.0);
                        max_mib = Some(max_mib.map_or(mib, |old| old.min(mib)));
                    }
                }
            }
        }
        if dir == Path::new(CGROUP_ROOT) {
            break;
        }
        let Some(parent) = dir.parent() else { break };
        if parent == dir || !parent.to_string_lossy().starts_with(CGROUP_ROOT) {
            break;
        }
        dir = parent.to_path_buf();
    }
    (current_mib, max_mib.map(round_mib))
}

fn child_command(program: &str, args: &[&str]) -> Command {
    let mut command = Command::new(program);
    command.args(args).env_clear();
    for key in [
        "PATH",
        "HOME",
        "USER",
        "LOGNAME",
        "LANG",
        "LANGUAGE",
        "LC_ALL",
        "LC_TIME",
        "TZ",
        "XDG_RUNTIME_DIR",
        "DBUS_SESSION_BUS_ADDRESS",
        "SYSTEMD_COLORS",
        "SYSTEMD_URLIFY",
    ] {
        if let Some(value) = std::env::var_os(key) {
            command.env(key, value);
        }
    }
    command
}

async fn read_bounded<R: tokio::io::AsyncRead + Unpin>(
    mut reader: R,
    budget: Arc<AtomicUsize>,
) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut chunk = [0u8; 16 * 1024];
    loop {
        let count = reader.read(&mut chunk).await.ok()?;
        if count == 0 {
            return Some(out);
        }
        if budget.fetch_add(count, Ordering::Relaxed) + count > MAX_OUTPUT {
            return None;
        }
        out.extend_from_slice(&chunk[..count]);
    }
}

async fn run_text(program: &str, args: &[&str], timeout: Duration) -> Option<String> {
    let mut command = child_command(program, args);
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command.spawn().ok()?;
    let stdout = child.stdout.take()?;
    let stderr = child.stderr.take()?;
    let budget = Arc::new(AtomicUsize::new(0));
    let stdout = read_bounded(stdout, budget.clone());
    let stderr = read_bounded(stderr, budget);
    let wait = child.wait();
    let result = tokio::time::timeout(timeout, async {
        let (status, stdout, stderr) = tokio::join!(wait, stdout, stderr);
        Some((status.ok()?, stdout?, stderr?))
    })
    .await;
    let Ok(Some((status, stdout, stderr))) = result else {
        return None;
    };
    if !status.success() || stdout.len() + stderr.len() > MAX_OUTPUT {
        return None;
    }
    Some(String::from_utf8_lossy(&stdout).into_owned())
}

fn args_match_mso(args: &str) -> bool {
    const NAMES: [&str; 3] = ["server.mjs", "pty-host.mjs", "mso-shell-host"];
    NAMES.iter().any(|name| {
        args.match_indices(name).any(|(at, _)| {
            let before_ok = args[..at]
                .chars()
                .next_back()
                .is_none_or(|ch| matches!(ch, '\\' | '/') || crate::reads::js_space(ch));
            let after_ok = args[at + name.len()..]
                .chars()
                .next()
                .is_none_or(crate::reads::js_space);
            before_ok && after_ok
        })
    })
}

async fn measure_baseline_rss() -> f64 {
    let mut by_pid: HashMap<u64, f64> = HashMap::new();
    if let Some(output) = run_text("ps", &["-eo", "pid,rss,args"], Duration::from_secs(5)).await {
        for line in output.split('\n').skip(1) {
            let line = trim_js(line);
            let Some((pid, rss, args)) = parse_pid_rss_args(line) else {
                continue;
            };
            if args_match_mso(args) {
                by_pid.insert(pid, rss);
            }
        }
    }
    let current = std::process::id() as u64;
    by_pid.entry(current).or_insert_with(|| {
        read_trimmed("/proc/self/status")
            .and_then(|status| proc_kib(&status, "VmRSS"))
            .unwrap_or(0.0)
    });
    let total_kb: f64 = by_pid.values().sum();
    round_mib(total_kb / 1024.0)
}

fn parse_pid_rss_args(line: &str) -> Option<(u64, f64, &str)> {
    let digits_end = line.bytes().take_while(u8::is_ascii_digit).count();
    if digits_end == 0 {
        return None;
    }
    let pid = line[..digits_end].parse::<u64>().ok()?;
    let rest = &line[digits_end..];
    let trimmed = trim_start_js(rest);
    if trimmed.len() == rest.len() {
        return None;
    }
    let rss_end = trimmed.bytes().take_while(u8::is_ascii_digit).count();
    if rss_end == 0 {
        return None;
    }
    let rss = trimmed[..rss_end].parse::<f64>().ok()?;
    let rest = &trimmed[rss_end..];
    let args = trim_start_js(rest);
    if args.len() == rest.len() || args.is_empty() {
        return None;
    }
    Some((pid, rss, args))
}

fn parse_pid_comm(line: &str) -> Option<(u64, &str)> {
    let digits_end = line.bytes().take_while(u8::is_ascii_digit).count();
    if digits_end == 0 {
        return None;
    }
    let pid = line[..digits_end].parse::<u64>().ok()?;
    let rest = &line[digits_end..];
    let comm = trim_start_js(rest);
    if comm.len() == rest.len() || comm.is_empty() {
        return None;
    }
    Some((pid, comm))
}

fn matches_artcraft_binary(comm: &str, names: &[&str]) -> bool {
    if names.contains(&comm) {
        return true;
    }
    if comm.encode_utf16().count() < 15 {
        return false;
    }
    names
        .iter()
        .any(|name| name.encode_utf16().count() > 15 && name.starts_with(comm))
}

async fn find_idle_artcraft_pids() -> Vec<u64> {
    let mut pids = Vec::new();
    let names = super::manifest::binary_names();
    let Some(output) = run_text("ps", &["-eo", "pid,comm"], Duration::from_secs(5)).await else {
        return pids;
    };
    let current = std::process::id() as u64;
    for line in output.split('\n').skip(1) {
        let line = trim_js(line);
        let Some((pid, comm)) = parse_pid_comm(line) else {
            continue;
        };
        if pid == current {
            continue;
        }
        if matches_artcraft_binary(trim_js(comm), &names) {
            pids.push(pid);
        }
    }
    pids
}

static PROBE_CACHE: OnceLock<Mutex<Option<(bool, Instant)>>> = OnceLock::new();

async fn probe_hard_limit() -> bool {
    let cache = PROBE_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(guard) = cache.lock() {
        if let Some((value, at)) = *guard {
            if at.elapsed() < PROBE_TTL {
                return value;
            }
        }
    }
    let started = Instant::now();
    let value = run_text(
        "systemd-run",
        &["--user", "--scope", "-p", "MemoryMax=64M", "true"],
        Duration::from_secs(3),
    )
    .await
    .is_some();
    if let Ok(mut guard) = cache.lock() {
        *guard = Some((value, started));
    }
    value
}

pub async fn measure() -> MemoryMeasurement {
    let (host_total_mib, host_available_mib) = read_host_memory();
    let (cgroup_current_mib, cgroup_max_mib) = read_cgroup_v2();
    let mso_baseline_rss_mib = measure_baseline_rss().await;
    let idle_artcraft_pids = find_idle_artcraft_pids().await;
    let effective_combined_cap = COMBINED_RAM_CAP_MIB
        .min(host_total_mib)
        .min(cgroup_max_mib.unwrap_or(f64::INFINITY));
    let remaining_combined_budget = (effective_combined_cap - mso_baseline_rss_mib).max(0.0);
    let host_available_headroom = (host_available_mib - OS_RESERVE_MIB).max(0.0);
    let cgroup_headroom_mib = match (cgroup_max_mib, cgroup_current_mib) {
        (Some(max), Some(current)) => Some((max - current - OS_RESERVE_MIB).max(0.0)),
        _ => None,
    };
    let available_worker_mib = WORKER_HARD_CAP_MIB
        .min(remaining_combined_budget)
        .min(host_available_headroom)
        .min(cgroup_headroom_mib.unwrap_or(f64::INFINITY))
        .floor();
    let hard_limit_available = probe_hard_limit().await;
    let admissible = hard_limit_available && available_worker_mib >= MIN_WORKER_FLOOR_MIB;
    let mut reasons: Vec<String> = Vec::new();
    if !hard_limit_available {
        reasons.push("Cgroup v2 MemoryMax hard limit is unavailable via systemd-run --user; RAM cannot be guaranteed.".to_owned());
        reasons.push("Enable a systemd user session with delegated cgroup v2 or use an authorized WSL worker.".to_owned());
    }
    if available_worker_mib < MIN_WORKER_FLOOR_MIB {
        reasons.push(format!(
            "Insufficient RAM headroom: {} MiB available, minimum {} MiB.",
            available_worker_mib as i64, MIN_WORKER_FLOOR_MIB as i64
        ));
        reasons.push("Lower preview resolution or use an authorized WSL worker.".to_owned());
    }
    MemoryMeasurement {
        timestamp: iso_now(),
        combined_cap_mib: COMBINED_RAM_CAP_MIB,
        worker_max_cap_mib: WORKER_HARD_CAP_MIB,
        host_total_mib,
        host_available_mib,
        os_reserve_mib: OS_RESERVE_MIB,
        mso_baseline_rss_mib,
        cgroup_current_mib,
        cgroup_max_mib,
        cgroup_headroom_mib,
        available_worker_mib,
        hard_limit_mechanism: if hard_limit_available {
            "systemd-cgroup-v2"
        } else {
            "none"
        },
        hard_limit_available,
        idle_artcraft_pids,
        admissible,
        block_reason: if admissible {
            None
        } else {
            Some(reasons.join(" "))
        },
    }
}

/// `new Date().toISOString()` for the current system clock.
pub fn iso_now() -> String {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis() as i64)
        .unwrap_or(0);
    iso_from_millis(millis)
}

pub fn iso_from_millis(millis: i64) -> String {
    let millis = millis.max(0);
    let seconds = millis / 1000;
    let ms = millis % 1000;
    let days = seconds / 86_400;
    let day_seconds = seconds % 86_400;
    let (year, month, day) = civil_from_days(days);
    let hour = day_seconds / 3600;
    let minute = (day_seconds % 3600) / 60;
    let second = day_seconds % 60;
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}.{ms:03}Z")
}

fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn formats_iso_timestamps_like_toiso_string() {
        assert_eq!(iso_from_millis(0), "1970-01-01T00:00:00.000Z");
        assert_eq!(
            iso_from_millis(1_798_905_004_360),
            "2027-01-02T15:50:04.360Z"
        );
    }

    #[test]
    fn parses_proc_and_ps_shapes() {
        let mem = "MemTotal:       32865064 kB\nMemAvailable:   26199816 kB\n";
        assert_eq!(proc_kib(mem, "MemTotal"), Some(32865064.0));
        assert_eq!(proc_kib(mem, "MemAvailable"), Some(26199816.0));
        assert_eq!(
            parse_pid_rss_args("123 456 /usr/bin/bun scripts/server.mjs --port 1"),
            Some((123, 456.0, "/usr/bin/bun scripts/server.mjs --port 1"))
        );
        assert_eq!(
            parse_pid_comm("42 photocraft-cli"),
            Some((42, "photocraft-cli"))
        );
        assert!(args_match_mso("/usr/bin/bun scripts/server.mjs"));
        assert!(args_match_mso("x mso-shell-host y"));
        assert!(!args_match_mso("/usr/bin/mso-server"));
        assert!(matches_artcraft_binary(
            "craft-anything-",
            &super::super::manifest::binary_names()
        ));
        assert!(!matches_artcraft_binary(
            "unrelated",
            &super::super::manifest::binary_names()
        ));
    }

    #[tokio::test]
    async fn stops_collecting_child_output_at_the_cap() {
        assert_eq!(
            run_text("sh", &["-c", "printf ok"], Duration::from_secs(5))
                .await
                .as_deref(),
            Some("ok")
        );
        assert!(run_text(
            "sh",
            &["-c", "head -c 5000000 /dev/zero"],
            Duration::from_secs(5)
        )
        .await
        .is_none());
    }

    #[test]
    fn memory_object_key_order_matches_bun() {
        let measurement = MemoryMeasurement {
            timestamp: "2027-01-02T00:00:00.000Z".into(),
            combined_cap_mib: 2048.0,
            worker_max_cap_mib: 700.0,
            host_total_mib: 1000.0,
            host_available_mib: 500.0,
            os_reserve_mib: 256.0,
            mso_baseline_rss_mib: 10.0,
            cgroup_current_mib: None,
            cgroup_max_mib: None,
            cgroup_headroom_mib: None,
            available_worker_mib: 244.0,
            hard_limit_mechanism: "none",
            hard_limit_available: false,
            idle_artcraft_pids: vec![1, 2],
            admissible: false,
            block_reason: Some("blocked".into()),
        };
        let text = crate::ordered_json::to_string(&measurement.to_json());
        assert!(text.starts_with("{\"timestamp\":\"2027-01-02T00:00:00.000Z\",\"combinedCapMiB\":2048,\"workerMaxCapMiB\":700,\"hostTotalMiB\":1000,\"hostAvailableMiB\":500,\"osReserveMiB\":256,\"msoBaselineRssMiB\":10,\"cgroupCurrentMiB\":null,\"cgroupMaxMiB\":null,\"cgroupHeadroomMiB\":null,\"availableWorkerMiB\":244,\"hardLimitMechanism\":\"none\",\"hardLimitAvailable\":false,\"idleArtcraftPids\":[1,2],\"admissible\":false,\"blockReason\":\"blocked\"}"));
    }
}
