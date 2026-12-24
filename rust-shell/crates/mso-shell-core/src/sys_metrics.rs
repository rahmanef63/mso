//! `GET /api/v1/sys/stats`, ported from `stats()` in `lib/host/sys.ts`.
//!
//! The numbers have to match Bun, not only the JSON keys: a whole CPU percentage,
//! network bytes per second (not totals since boot) and no container interfaces.
//! `crates/mso-server/tests/sys_parity.rs` checks the parsers against values that the
//! TypeScript functions produced from the same input.

#[cfg(target_os = "linux")]
use std::fs;
#[cfg(target_os = "linux")]
use std::sync::Mutex;
#[cfg(target_os = "linux")]
use std::thread;
#[cfg(target_os = "linux")]
use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct CpuTimes {
    pub idle: u64,
    pub total: u64,
}

/// Received and sent bytes: totals since boot in a sample, bytes per second in a snapshot.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct NetBytes {
    pub rx: u64,
    pub tx: u64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct NativeSysSnapshot {
    pub cpu_pct: u64,
    pub cpu_cores: usize,
    pub mem_used: u64,
    pub mem_total: u64,
    pub disk_used: u64,
    pub disk_total: u64,
    pub net: NetBytes,
    pub uptime_ms: u64,
}

impl NativeSysSnapshot {
    /// Same keys in the same order as Bun.
    pub fn to_json(&self) -> String {
        format!(
            r#"{{"cpu":{{"pct":{},"cores":{}}},"mem":{{"used":{},"total":{}}},"disk":{{"used":{},"total":{}}},"net":{{"rx":{},"tx":{}}},"uptime":{}}}"#,
            self.cpu_pct,
            self.cpu_cores,
            self.mem_used,
            self.mem_total,
            self.disk_used,
            self.disk_total,
            self.net.rx,
            self.net.tx,
            self.uptime_ms,
        )
    }
}

/// `Math.round` for the non-negative values used here.
pub(crate) fn js_round(value: f64) -> u64 {
    (value + 0.5).floor() as u64
}

/// The aggregate `cpu` line of `/proc/stat`. Guest time (fields 9 and 10) is already
/// counted inside user and nice, so only the first eight fields are summed.
pub fn parse_cpu_times(stat: &str) -> CpuTimes {
    let line = stat.lines().next().unwrap_or("");
    let ticks: Vec<u64> = line
        .split_whitespace()
        .skip(1)
        .take(8)
        .map(|field| field.parse().unwrap_or(0))
        .collect();
    let at = |index: usize| ticks.get(index).copied().unwrap_or(0);
    CpuTimes { idle: at(3) + at(4), total: ticks.iter().sum() }
}

/// Container plumbing. A packet for a container crosses its veth, the bridge and the
/// uplink, so counting these would report Docker traffic several times.
fn is_relay_interface(name: &str) -> bool {
    const PREFIXES: [&str; 10] =
        ["veth", "br-", "virbr", "vnet", "cni", "flannel", "cali", "lxc", "ifb", "dummy"];
    PREFIXES.iter().any(|prefix| name.starts_with(prefix))
        || name
            .strip_prefix("docker")
            .is_some_and(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
}

/// Totals since boot from `/proc/net/dev`, without loopback and container interfaces.
pub fn parse_net_totals(raw: &str) -> NetBytes {
    let mut totals = NetBytes::default();
    for line in raw.lines().skip(2) {
        let Some((name, counters)) = line.split_once(':') else {
            continue;
        };
        let name = name.trim();
        if name.is_empty() || name == "lo" || is_relay_interface(name) {
            continue;
        }
        let columns: Vec<&str> = counters.split_whitespace().collect();
        if columns.len() < 9 {
            continue;
        }
        totals.rx += columns[0].parse::<u64>().unwrap_or(0);
        totals.tx += columns[8].parse::<u64>().unwrap_or(0);
    }
    totals
}

/// Whole percent of non-idle time between two samples, from 0 to 100.
pub fn cpu_pct_between(a: CpuTimes, b: CpuTimes) -> u64 {
    if b.total <= a.total {
        return 0;
    }
    let total = (b.total - a.total) as f64;
    // Idle time can step back by a tick on some kernels, so keep the sign.
    let idle = b.idle as f64 - a.idle as f64;
    js_round(((1.0 - idle / total) * 100.0).clamp(0.0, 100.0))
}

/// Bytes per second between two samples. A counter that went backwards reads as zero.
pub fn net_rate_between(a: NetBytes, b: NetBytes, elapsed_ms: u64) -> NetBytes {
    if elapsed_ms == 0 {
        return NetBytes::default();
    }
    let seconds = elapsed_ms as f64 / 1000.0;
    let rate = |from: u64, to: u64| js_round(to.saturating_sub(from) as f64 / seconds);
    NetBytes { rx: rate(a.rx, b.rx), tx: rate(a.tx, b.tx) }
}

/// Used and total bytes. Bun's `os.freemem()` is `MemAvailable`.
pub fn parse_meminfo(raw: &str) -> Option<(u64, u64)> {
    let bytes = |key: &str| {
        raw.lines()
            .find_map(|line| line.strip_prefix(key)?.strip_prefix(':'))?
            .split_whitespace()
            .next()?
            .parse::<u64>()
            .ok()
            .map(|kib| kib * 1024)
    };
    let total = bytes("MemTotal").filter(|total| *total > 0)?;
    let available = bytes("MemAvailable").or_else(|| bytes("MemFree"))?;
    Some((total.saturating_sub(available), total))
}

/// `os.uptime()` is `sysinfo(2)`, which rounds a started second up.
pub fn parse_uptime_ms(raw: &str) -> Option<u64> {
    let seconds: f64 = raw.split_whitespace().next()?.parse().ok()?;
    (seconds.is_finite() && seconds >= 0.0).then(|| seconds.ceil() as u64 * 1000)
}

/// Counts the `cpu<N>` lines of `/proc/stat`.
pub fn count_cpu_cores(stat: &str) -> usize {
    stat.lines()
        .filter_map(|line| line.strip_prefix("cpu"))
        .filter(|rest| rest.starts_with(|c: char| c.is_ascii_digit()))
        .count()
}

// CPU and network both need two samples. The last one is kept so that a poll within
// this window answers at once. Below the minimum the difference is a handful of ticks;
// above the maximum it would report an average as the current load.
#[cfg(target_os = "linux")]
const REUSE_MIN: Duration = Duration::from_millis(200);
#[cfg(target_os = "linux")]
const REUSE_MAX: Duration = Duration::from_secs(10);
#[cfg(target_os = "linux")]
const SAMPLE_GAP: Duration = Duration::from_millis(120);

#[cfg(target_os = "linux")]
#[derive(Clone, Copy)]
struct Sample {
    at: Instant,
    cpu: CpuTimes,
    net: Option<NetBytes>,
}

#[cfg(target_os = "linux")]
static LAST_SAMPLE: Mutex<Option<Sample>> = Mutex::new(None);

/// Takes one sample and returns the `/proc/stat` text it came from.
#[cfg(target_os = "linux")]
fn take_sample() -> (Sample, String) {
    let stat = fs::read_to_string("/proc/stat").unwrap_or_default();
    let net = fs::read_to_string("/proc/net/dev").ok().map(|raw| parse_net_totals(&raw));
    (Sample { at: Instant::now(), cpu: parse_cpu_times(&stat), net }, stat)
}

#[cfg(target_os = "linux")]
fn read_root_disk_bytes() -> (u64, u64) {
    let Ok(stat) = nix::sys::statfs::statfs("/") else {
        return (0, 0);
    };
    let block = stat.block_size() as u64;
    let total = stat.blocks() * block;
    (total.saturating_sub(stat.blocks_free() * block), total)
}

/// Reads a live snapshot of this host.
#[cfg(target_os = "linux")]
pub fn read_linux_snapshot() -> Result<NativeSysSnapshot, String> {
    let previous = *LAST_SAMPLE.lock().unwrap_or_else(|e| e.into_inner());
    let first = previous
        .filter(|sample| (REUSE_MIN..=REUSE_MAX).contains(&sample.at.elapsed()))
        .unwrap_or_else(|| {
            let (sample, _) = take_sample();
            thread::sleep(SAMPLE_GAP);
            sample
        });
    let (last, stat) = take_sample();
    *LAST_SAMPLE.lock().unwrap_or_else(|e| e.into_inner()) = Some(last);

    let net = match (first.net, last.net) {
        (Some(a), Some(b)) => {
            net_rate_between(a, b, last.at.duration_since(first.at).as_millis() as u64)
        }
        _ => NetBytes::default(),
    };
    let meminfo = fs::read_to_string("/proc/meminfo").map_err(|e| format!("/proc/meminfo: {e}"))?;
    let (mem_used, mem_total) = parse_meminfo(&meminfo).ok_or("/proc/meminfo: unexpected format")?;
    let uptime = fs::read_to_string("/proc/uptime").map_err(|e| format!("/proc/uptime: {e}"))?;
    let (disk_used, disk_total) = read_root_disk_bytes();

    Ok(NativeSysSnapshot {
        cpu_pct: cpu_pct_between(first.cpu, last.cpu),
        cpu_cores: count_cpu_cores(&stat),
        mem_used,
        mem_total,
        disk_used,
        disk_total,
        net,
        uptime_ms: parse_uptime_ms(&uptime).ok_or("/proc/uptime: unexpected format")?,
    })
}

#[cfg(not(target_os = "linux"))]
pub fn read_linux_snapshot() -> Result<NativeSysSnapshot, String> {
    Err("host metrics are only read natively on Linux".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn meminfo_uses_available_memory_and_falls_back_to_free() {
        let raw = "MemTotal:       16384000 kB\nMemFree:         2000000 kB\nMemAvailable:   10240000 kB\n";
        assert_eq!(parse_meminfo(raw), Some((6_144_000 * 1024, 16_384_000 * 1024)));
        let old_kernel = "MemTotal: 1000 kB\nMemFree: 400 kB\n";
        assert_eq!(parse_meminfo(old_kernel), Some((600 * 1024, 1000 * 1024)));
        assert_eq!(parse_meminfo("MemTotal: 1000 kB\nMemAvailable: 2000 kB\n"), Some((0, 1000 * 1024)));
        for bad in ["", "MemTotal: 0 kB\nMemAvailable: 0 kB\n", "MemAvailable: 1000 kB\n", "MemTotal: 1000 kB\n"] {
            assert_eq!(parse_meminfo(bad), None, "{bad}");
        }
    }

    #[test]
    fn uptime_rounds_up_like_sysinfo() {
        assert_eq!(parse_uptime_ms("639.93 10141.05\n"), Some(640_000));
        assert_eq!(parse_uptime_ms("42.00 1.0"), Some(42_000));
        for bad in ["", "-5.0 1.0", "NaN 1.0", "inf 1.0", "soon 1.0"] {
            assert_eq!(parse_uptime_ms(bad), None, "{bad}");
        }
    }

    #[test]
    fn cpu_percentage_is_whole_and_bounded() {
        let at = |idle, total| CpuTimes { idle, total };
        assert_eq!(cpu_pct_between(at(800, 1000), at(825, 1100)), 75);
        assert_eq!(cpu_pct_between(at(0, 0), at(995, 1000)), 1);
        assert_eq!(cpu_pct_between(at(0, 0), at(996, 1000)), 0);
        assert_eq!(cpu_pct_between(at(5, 500), at(5, 500)), 0);
        assert_eq!(cpu_pct_between(at(5, 600), at(5, 500)), 0);
        assert_eq!(cpu_pct_between(at(10, 500), at(9, 600)), 100);
    }

    #[test]
    fn network_is_a_rate_and_never_negative() {
        let at = |rx, tx| NetBytes { rx, tx };
        assert_eq!(net_rate_between(at(1000, 500), at(4000, 1250), 1500), at(2000, 500));
        assert_eq!(net_rate_between(at(4000, 500), at(1000, 501), 120), at(0, 8));
        assert_eq!(net_rate_between(at(0, 0), at(1000, 1000), 0), at(0, 0));
    }

    #[test]
    fn counts_cores_without_the_aggregate_line() {
        assert_eq!(count_cpu_cores("cpu  1 2 3\ncpu0 1 2 3\ncpu1 1 2 3\ncpu11 1\nintr 1\n"), 3);
    }

    #[test]
    fn json_keeps_the_bun_keys_and_order() {
        let snapshot = NativeSysSnapshot {
            cpu_pct: 38,
            cpu_cores: 8,
            mem_used: 4_294_967_296,
            mem_total: 17_179_869_184,
            disk_used: 42_949_672_960,
            disk_total: 107_374_182_400,
            net: NetBytes { rx: 125_000, tx: 47_500 },
            uptime_ms: 86_400_000,
        };
        assert_eq!(
            snapshot.to_json(),
            r#"{"cpu":{"pct":38,"cores":8},"mem":{"used":4294967296,"total":17179869184},"disk":{"used":42949672960,"total":107374182400},"net":{"rx":125000,"tx":47500},"uptime":86400000}"#
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn reads_a_live_snapshot() {
        let snapshot = read_linux_snapshot().expect("live /proc snapshot");
        assert!(snapshot.cpu_cores >= 1);
        assert!(snapshot.cpu_pct <= 100);
        assert!(snapshot.mem_total > 0 && snapshot.mem_used <= snapshot.mem_total);
        assert!(snapshot.disk_total > 0 && snapshot.disk_used <= snapshot.disk_total);
        assert!(snapshot.uptime_ms > 0 && snapshot.uptime_ms.is_multiple_of(1000));
    }
}
