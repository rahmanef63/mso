//! `GET /api/v1/sys/processes`, ported from `processes()` in `lib/host/sys.ts`.
//!
//! Bun runs `ps -eo pid,comm,pcpu,rss,stat --sort=-pcpu` and parses the text. This reads
//! the same facts from `/proc`, so it starts no child process. Compared with procps-ng
//! 4.0.4, which decides how a value looks: `pcpu` is CPU time over the life of the
//! process, `comm` is cut at 15 characters and `stat` carries the flags after the state.

use std::fmt::Write as _;
#[cfg(target_os = "linux")]
use std::fs;

use crate::sys_metrics::js_round;

/// Bun keeps the 40 busiest processes.
pub const MAX_PROCESSES: usize = 40;
/// Width of the `comm` column in `ps`.
const NAME_WIDTH: usize = 15;

#[derive(Debug, Clone, PartialEq)]
pub struct NativeProcess {
    pub pid: u32,
    pub name: String,
    pub cpu: f64,
    /// Resident memory in MiB, rounded.
    pub mem: u64,
    pub status: String,
}

/// `ps` shows control characters and undecodable bytes as `?` and cuts the column. Bun
/// then splits the line on whitespace and joins the name again with single spaces.
fn display_name(comm: &str) -> String {
    let shown: String = comm
        .chars()
        .map(|c| if c.is_control() || c == char::REPLACEMENT_CHARACTER { '?' } else { c })
        .take(NAME_WIDTH)
        .collect();
    shown.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// `ps` prints one decimal, and none above 999.
fn display_pcpu(value: f64) -> f64 {
    let decimals = if value > 999.0 { 0 } else { 1 };
    format!("{value:.decimals$}").parse().unwrap_or(0.0)
}

fn status_kib(status: &str, key: &str) -> u64 {
    status
        .lines()
        .find_map(|line| line.strip_prefix(key)?.strip_prefix(':'))
        .and_then(|value| value.split_whitespace().next()?.parse().ok())
        .unwrap_or(0)
}

/// One row from `/proc/<pid>/stat` and `/proc/<pid>/status`, with the exact CPU share
/// that decides the order. `None` for text that is not a process.
fn parse_process(stat: &str, status: &str, now_ticks: u64) -> Option<(f64, NativeProcess)> {
    // The name is in parentheses and may itself contain spaces and parentheses.
    let (open, close) = (stat.find('(')?, stat.rfind(')')?);
    let pid: u32 = stat[..open].trim().parse().ok().filter(|pid| *pid > 0)?;
    let name = display_name(stat.get(open + 1..close)?);
    if name.is_empty() {
        return None;
    }
    let fields: Vec<&str> = stat[close + 1..].split_whitespace().collect();
    let number = |index: usize| fields.get(index)?.parse::<i64>().ok();
    let state = fields.first().filter(|state| state.len() == 1)?;
    let (group, session, terminal_group) = (number(2)?, number(3)?, number(5)?);
    let cpu_ticks = number(11)? + number(12)?;
    let (nice, threads, started) = (number(16)?, number(17)?, number(19)?);

    let mut flags = (*state).to_string();
    if nice != 0 {
        flags.push(if nice < 0 { '<' } else { 'N' });
    }
    if status_kib(status, "VmLck") > 0 {
        flags.push('L');
    }
    if session == i64::from(pid) {
        flags.push('s');
    }
    if threads > 1 {
        flags.push('l');
    }
    if group == terminal_group {
        flags.push('+');
    }

    let alive = now_ticks as i64 - started;
    let share = if alive > 0 { cpu_ticks as f64 * 100.0 / alive as f64 } else { 0.0 };
    let process = NativeProcess {
        pid,
        name,
        cpu: display_pcpu(share),
        mem: js_round(status_kib(status, "VmRSS") as f64 / 1024.0),
        status: flags,
    };
    Some((share, process))
}

/// The busiest processes first, equal ones by pid. `entries` holds the `stat` and
/// `status` text of each process, and `now_ticks` the clock ticks since boot.
pub fn list_processes<'a>(
    entries: impl IntoIterator<Item = (&'a str, &'a str)>,
    now_ticks: u64,
) -> Vec<NativeProcess> {
    let rows = entries.into_iter().filter_map(|(stat, status)| parse_process(stat, status, now_ticks));
    busiest(rows.collect())
}

fn busiest(mut rows: Vec<(f64, NativeProcess)>) -> Vec<NativeProcess> {
    rows.sort_unstable_by(|(a, left), (b, right)| b.total_cmp(a).then(left.pid.cmp(&right.pid)));
    rows.truncate(MAX_PROCESSES);
    rows.into_iter().map(|(_, process)| process).collect()
}

/// `sysconf(_SC_CLK_TCK)`, which the kernel also passes in the auxiliary vector.
#[cfg(target_os = "linux")]
fn clock_ticks_per_second() -> u64 {
    const AT_CLKTCK: usize = 17;
    const WORD: usize = std::mem::size_of::<usize>();
    let auxv = fs::read("/proc/self/auxv").unwrap_or_default();
    let word = |bytes: &[u8]| bytes.try_into().map(usize::from_ne_bytes).unwrap_or(0);
    auxv.as_chunks::<{ 2 * WORD }>()
        .0
        .iter()
        .find(|entry| word(&entry[..WORD]) == AT_CLKTCK)
        .map(|entry| word(&entry[WORD..]) as u64)
        .filter(|hertz| *hertz > 0)
        .unwrap_or(100)
}

/// Reads the process list of this host. A process that exits during the scan is skipped.
#[cfg(target_os = "linux")]
pub fn read_linux_processes() -> Result<Vec<NativeProcess>, String> {
    let uptime = fs::read_to_string("/proc/uptime").map_err(|e| format!("/proc/uptime: {e}"))?;
    let seconds: f64 = uptime
        .split_whitespace()
        .next()
        .and_then(|value| value.parse().ok())
        .ok_or("/proc/uptime: unexpected format")?;
    let now_ticks = (seconds * clock_ticks_per_second() as f64) as u64;

    let read = |path: std::path::PathBuf| {
        fs::read(path).ok().map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
    };
    let entries = fs::read_dir("/proc").map_err(|e| format!("/proc: {e}"))?;
    let rows = entries
        .flatten()
        .filter(|entry| entry.file_name().as_encoded_bytes().iter().all(u8::is_ascii_digit))
        .filter_map(|entry| {
            let dir = entry.path();
            parse_process(&read(dir.join("stat"))?, &read(dir.join("status"))?, now_ticks)
        })
        .collect();
    Ok(busiest(rows))
}

#[cfg(not(target_os = "linux"))]
pub fn read_linux_processes() -> Result<Vec<NativeProcess>, String> {
    Err("the process list is only read natively on Linux".to_string())
}

/// Same keys in the same order as Bun. Control characters never reach this point
/// because `display_name` replaced them.
pub fn processes_to_json(list: &[NativeProcess]) -> String {
    let mut out = String::with_capacity(list.len() * 72 + 2);
    out.push('[');
    for (index, item) in list.iter().enumerate() {
        if index > 0 {
            out.push(',');
        }
        let name = item.name.replace('\\', "\\\\").replace('"', "\\\"");
        let _ = write!(
            out,
            r#"{{"pid":{},"name":"{name}","cpu":{},"mem":{},"status":"{}"}}"#,
            item.pid, item.cpu, item.mem, item.status
        );
    }
    out.push(']');
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: u64 = 10_000;

    /// A `stat` line with the fields this module reads; the rest are zero.
    fn stat(pid: u32, comm: &str, cpu_ticks: u64, started: u64) -> String {
        format!("{pid} ({comm}) S 1 {pid} 1 0 -1 0 0 0 0 0 {cpu_ticks} 0 0 0 20 0 1 0 {started} 0 0\n")
    }

    #[test]
    fn keeps_the_40_busiest_and_breaks_ties_by_pid() {
        let stats: Vec<String> = (1..=100).rev().map(|pid| stat(pid, "worker", u64::from(pid / 2), 0)).collect();
        let list = list_processes(stats.iter().map(|raw| (raw.as_str(), "")), NOW);
        assert_eq!(list.len(), MAX_PROCESSES);
        let pids: Vec<u32> = list.iter().take(5).map(|item| item.pid).collect();
        assert_eq!(pids, [100, 98, 99, 96, 97]);
    }

    #[test]
    fn share_is_cpu_time_over_lifetime() {
        let cases = [(3300, 0, 33.0), (1, 0, 0.0), (5, 0, 0.1), (50, 9_900, 50.0), (200, 9_900, 200.0), (1200, 9_900, 1200.0), (5, 10_000, 0.0), (5, 10_001, 0.0)];
        for (ticks, started, expected) in cases {
            let raw = stat(7, "job", ticks, started);
            let list = list_processes([(raw.as_str(), "")], NOW);
            assert_eq!(list[0].cpu, expected, "{ticks} ticks since {started}");
        }
    }

    #[test]
    fn skips_text_that_is_not_a_process() {
        let blank = stat(7, "   ", 1, 0);
        for bad in ["", "7 job S 1", "7 )job( S 1", "x (job) S 1", "0 (job) S 1", "7 (job)", "7 (job) S 1 2 3", &blank] {
            assert!(list_processes([(bad, "")], NOW).is_empty(), "{bad}");
        }
    }

    #[test]
    fn json_escapes_names_and_prints_numbers_like_javascript() {
        let item = |name: &str, cpu| NativeProcess { pid: 7, name: name.into(), cpu, mem: 64, status: "Ssl".into() };
        assert_eq!(processes_to_json(&[]), "[]");
        assert_eq!(
            processes_to_json(&[item(r#"a "b" \c"#, 12.0), item("héllo", 0.1)]),
            r#"[{"pid":7,"name":"a \"b\" \\c","cpu":12,"mem":64,"status":"Ssl"},{"pid":7,"name":"héllo","cpu":0.1,"mem":64,"status":"Ssl"}]"#
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn reads_live_processes_without_starting_one() {
        let list = read_linux_processes().expect("live /proc scan");
        assert!(!list.is_empty() && list.len() <= MAX_PROCESSES);
        assert!(list.windows(2).all(|pair| pair[0].cpu >= pair[1].cpu));
        assert!(list.iter().all(|item| item.name != "ps" || item.pid != std::process::id()));
    }
}
