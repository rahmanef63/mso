// SERVER-ONLY. Read-only host snapshot for mso_system. No installs, mutations or LLM calls.
import os from "os";
import { execFile } from "node:child_process";
import { accessSync, constants as fsConstants, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { SysStats } from "@/lib/contracts/os-api";
import { processes, stats } from "./sys";
const execFileAsync = promisify(execFile);
const round1 = (n: number) => Math.round(n * 10) / 10, round2 = (n: number) => Math.round(n * 100) / 100;
export type SnapshotProcess = { pid: number; command: string; cpu_percent: number; memory_percent: number | null; memory_kb: number; status: string };
export type SnapshotMemory = { total_bytes: number; used_bytes: number; available_bytes: number; used_percent: number | null };
export type SnapshotSwap = { total_bytes: number; used_bytes: number; free_bytes: number; used_percent: number | null };
export type SnapshotDisk = { mount: string; total_bytes: number; used_bytes: number; available_bytes: number; used_percent: number };
export type SnapshotHost = { hostname: string; os: string; platform: string; release: string; arch: string; environment: string; is_wsl: boolean; wsl_distro: string | null; scope_note: string; uptime_seconds: number };
export type SnapshotCpu = { model: string; logical_cores: number; usage_percent: number; load_avg_1m: number | null; load_avg_5m: number | null; load_avg_15m: number | null };
export type SnapshotGpu = { available: boolean | null; devices: Array<{ name: string; memory_mb?: number | null }> };
export type SystemSnapshot = { host: SnapshotHost; cpu: SnapshotCpu; memory: SnapshotMemory; swap: SnapshotSwap | null; disks: SnapshotDisk[]; gpu: SnapshotGpu; top_cpu_processes: SnapshotProcess[]; top_memory_processes: SnapshotProcess[]; warnings: string[] };
export class SnapshotTargetError extends Error {
  code = "TARGET_UNAVAILABLE" as const;
  target: string;
  environment: string;
  constructor(target: string, environment: string) {
    const scope = environment === "wsl"
      ? "WSL reports Linux guest resources only; Windows host CPU, RAM, disks and GPU are not visible from a WSL target."
      : "Snapshots are read-only and limited to this local host.";
    super(`TARGET_UNAVAILABLE: this host runs ${environment} and cannot directly inspect target "${target}". ${scope}`);
    this.name = "SnapshotTargetError";
    this.target = target;
    this.environment = environment;
  }
}
export function detectHostEnvironment(): { isWsl: boolean; wslDistro: string | null; environment: string } {
  let version = "";
  if (process.platform === "linux") try { version = readFileSync("/proc/version", "utf8").toLowerCase(); } catch { /* no proc */ }
  const isWsl = process.platform === "linux" && (version.includes("microsoft") || version.includes("wsl"));
  const environment = isWsl ? "wsl" : process.platform === "linux" ? "linux" : process.platform;
  return { isWsl, wslDistro: process.env.WSL_DISTRO_NAME ?? null, environment };
}
function collectMemoryAndSwap(): { memory: SnapshotMemory; swap: SnapshotSwap | null } {
  let info: Record<string, number> | null = null;
  try {
    info = {};
    for (const line of readFileSync("/proc/meminfo", "utf8").split("\n")) {
      const match = /^(\w+):\s+(\d+)/.exec(line.trim());
      if (match) info[match[1]] = Number(match[2]);
    }
  } catch { info = null; }
  let total = os.totalmem(), available = os.freemem();
  if (info && typeof info.MemTotal === "number" && typeof info.MemAvailable === "number") {
    total = info.MemTotal * 1024; available = info.MemAvailable * 1024;
  }
  const used = Math.max(0, total - available);
  const memory: SnapshotMemory = { total_bytes: total, used_bytes: used, available_bytes: available, used_percent: total > 0 ? round1((used / total) * 100) : null };
  let swap: SnapshotSwap | null = null;
  if (info && typeof info.SwapTotal === "number" && typeof info.SwapFree === "number") {
    const swapTotal = info.SwapTotal * 1024, free = info.SwapFree * 1024, swapUsed = Math.max(0, swapTotal - free);
    swap = { total_bytes: swapTotal, used_bytes: swapUsed, free_bytes: free, used_percent: swapTotal > 0 ? round1((swapUsed / swapTotal) * 100) : null };
  }
  return { memory, swap };
}
function collectCpu(stat: SysStats): SnapshotCpu {
  const cpus = os.cpus(), loads = process.platform === "win32" ? null : os.loadavg();
  return {
    model: cpus[0]?.model?.trim() || "unknown", logical_cores: cpus.length || stat.cpu.cores || 0, usage_percent: stat.cpu.pct,
    load_avg_1m: loads ? round2(loads[0] ?? 0) : null, load_avg_5m: loads ? round2(loads[1] ?? 0) : null, load_avg_15m: loads ? round2(loads[2] ?? 0) : null,
  };
}
const VIRTUAL_FS = /^(tmpfs|devtmpfs|udev|none|proc|sysfs|cgroup2?|devpts|mqueue|securityfs|pstore|debugfs|tracefs|configfs|fusectl|hugetlbfs|autofs|binfmt_misc|nsfs|efivarfs)$/;
function parseDf(output: string): SnapshotDisk[] {
  const disks: SnapshotDisk[] = [];
  for (const line of output.split("\n").slice(1)) {
    const match = /^(\S+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%\s+(.+)$/.exec(line.trim());
    if (!match || VIRTUAL_FS.test(match[1])) continue;
    if (match[1].startsWith("/dev/loop") && match[5] === "100") continue; // snap/ISO image: full by construction
    disks.push({ mount: match[6].trim(), total_bytes: Number(match[2]) * 1024, used_bytes: Number(match[3]) * 1024, available_bytes: Number(match[4]) * 1024, used_percent: Number(match[5]) });
  }
  return disks;
}
async function collectDisks(stat: SysStats): Promise<SnapshotDisk[]> {
  if (process.platform !== "win32") {
    try {
      // Exit 1 means some mount was unreadable; the rows for the others are still valid.
      const { stdout } = await execFileAsync("df", ["-kP"], { timeout: 3000, maxBuffer: 1_000_000 })
        .catch((error: { stdout?: string }) => ({ stdout: error.stdout ?? "" }));
      const disks = parseDf(stdout);
      if (disks.length) return disks;
    } catch { /* fall through to stats disk */ }
  }
  if (stat.disk.total > 0) {
    const total = stat.disk.total, used = Math.min(stat.disk.used, total), available = Math.max(0, total - used);
    return [{ mount: process.platform === "win32" ? os.homedir() : "/", total_bytes: total, used_bytes: used, available_bytes: available, used_percent: round1((used / total) * 100) }];
  }
  return [];
}
const NVIDIA_FALLBACK_PATHS = ["/usr/bin/nvidia-smi", "/usr/local/bin/nvidia-smi", "/usr/local/nvidia/bin/nvidia-smi", "/usr/lib/wsl/lib/nvidia-smi"];
function findNvidiaSmi(): string | null {
  const sep = process.platform === "win32" ? ";" : ":";
  const candidates = (process.env.PATH ?? "").split(sep).filter(Boolean).flatMap((dir) =>
    process.platform === "win32" ? [path.join(dir, "nvidia-smi.exe"), path.join(dir, "nvidia-smi")] : [path.join(dir, "nvidia-smi")]);
  candidates.push(...NVIDIA_FALLBACK_PATHS, "C:\\Windows\\System32\\nvidia-smi.exe");
  for (const candidate of candidates) try { accessSync(candidate, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK); return candidate; } catch { /* keep looking */ }
  return null;
}
async function collectGpu(): Promise<SnapshotGpu> {
  const binary = findNvidiaSmi();
  if (binary) {
    try {
      const { stdout } = await execFileAsync(binary, ["--query-gpu=name,memory.total", "--format=csv,noheader,nounits"], { timeout: 1500, maxBuffer: 200_000 });
      const devices = stdout.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => {
        const comma = line.indexOf(","), name = (comma >= 0 ? line.slice(0, comma) : line).trim() || "GPU";
        const memory = comma >= 0 ? Number(line.slice(comma + 1).trim()) : NaN;
        return { name, memory_mb: Number.isFinite(memory) ? memory : null };
      });
      if (devices.length) return { available: true, devices };
    } catch { /* fall through to device check */ }
  }
  if (process.platform !== "win32" && (existsSync("/dev/nvidia0") || existsSync("/dev/dxg"))) return { available: true, devices: [] };
  return { available: false, devices: [] };
}
const SECRET_FLAG = /(^|[-_])(password|passwd|pass|pwd|token|secret|api-?key|apikey|key|auth|authorization|credential|credentials)([-_]|$)/i;
export function redactProcessArgs(cmd: string): string {
  if (!cmd) return cmd;
  let out = cmd.replace(/([a-z][a-z0-9+.-]*:\/\/)([^/\s:@]*):([^/\s@]+)@/gi, "$1[REDACTED]@");
  out = out.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi, "$1 [REDACTED]");
  out = out.replace(/(--[A-Za-z0-9][A-Za-z0-9-]*)(\s*=\s*|\s+)(?:"[^"]*"|'[^']*'|[^\s]+)/g, (match, flag: string, sep: string) =>
    SECRET_FLAG.test(flag) ? `${flag}${sep}[REDACTED]` : match);
  out = out.replace(/\b([A-Za-z_][A-Za-z0-9_]*)=(?:"[^"]*"|'[^']*'|[^\s]+)/g, (match, key: string) =>
    /(?:key|token|secret|password|passwd|pwd|credential|authorization|auth)(?:s|_)?$/i.test(key) ? `${key}=[REDACTED]` : match);
  return out;
}
function parsePsArgs(output: string, totalBytes: number | null): SnapshotProcess[] {
  const rows: SnapshotProcess[] = [];
  for (const line of output.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const fields = trimmed.split(/\s+/);
    if (fields.length < 5) continue;
    const pid = Number(fields[0]);
    if (!Number.isInteger(pid) || pid <= 0) continue;
    const cpu = Number(fields[fields.length - 3]), rssKb = Number(fields[fields.length - 2]);
    const memoryKb = Number.isFinite(rssKb) ? Math.max(0, Math.round(rssKb)) : 0;
    rows.push({
      pid, command: redactProcessArgs(fields.slice(1, fields.length - 3).join(" ")), cpu_percent: Number.isFinite(cpu) ? cpu : 0,
      memory_percent: totalBytes && totalBytes > 0 ? round2(((memoryKb * 1024) / totalBytes) * 100) : null, memory_kb: memoryKb, status: fields[fields.length - 1] ?? "",
    });
  }
  return rows;
}
async function collectProcesses(totalBytes: number | null): Promise<SnapshotProcess[]> {
  if (process.platform !== "win32") {
    try {
      const args = process.platform === "darwin"
        ? ["-axo", "pid=,args=,pcpu=,rss=,stat="]
        : ["-eo", "pid=,args=,pcpu=,rss=,stat=", "--sort=-pcpu", "--no-headers"];
      const { stdout } = await execFileAsync("ps", args, { timeout: 5000, maxBuffer: 2_000_000 });
      const parsed = parsePsArgs(stdout, totalBytes);
      if (parsed.length) return parsed;
    } catch { /* fall through to sys.processes */ }
  }
  const list = await processes();
  return list.map((proc) => {
    const memoryKb = Math.max(0, Math.round((Number.isFinite(proc.mem) ? proc.mem : 0) * 1024));
    return {
      pid: proc.pid, command: redactProcessArgs(proc.name), cpu_percent: Number.isFinite(proc.cpu) ? proc.cpu : 0,
      memory_percent: totalBytes && totalBytes > 0 ? round2(((memoryKb * 1024) / totalBytes) * 100) : null, memory_kb: memoryKb, status: proc.status || "",
    };
  });
}
function buildWarnings(memory: SnapshotMemory, swap: SnapshotSwap | null, cpu: SnapshotCpu, disks: SnapshotDisk[]): string[] {
  const warnings: string[] = [];
  if (memory.used_percent !== null && memory.used_percent >= 85) warnings.push(`memory usage is ${memory.used_percent}% (threshold 85%)`);
  if (swap && swap.total_bytes > 0 && swap.used_percent !== null && swap.used_percent >= 75) warnings.push(`swap usage is ${swap.used_percent}% (threshold 75%)`);
  for (const disk of disks) if (disk.used_percent >= 85) warnings.push(`disk ${disk.mount} usage is ${disk.used_percent}% (threshold 85%)`);
  if (cpu.load_avg_1m !== null && cpu.logical_cores > 0 && cpu.load_avg_1m > cpu.logical_cores * 1.5) {
    warnings.push(`1m load average ${cpu.load_avg_1m} exceeds ${round2(cpu.logical_cores * 1.5)} (${cpu.logical_cores} cores * 1.5)`);
  }
  return warnings;
}
export async function collectSystemSnapshot(
  opts: { target?: string; detail?: "summary" | "full"; top_n?: number } = {},
): Promise<SystemSnapshot> {
  const env = detectHostEnvironment(), target = opts.target ?? "local";
  if (target !== "local" && target !== env.environment) throw new SnapshotTargetError(target, env.environment);
  const detail = opts.detail ?? "summary";
  if (detail !== "summary" && detail !== "full") {
    const error = new Error('detail must be "summary" or "full"') as Error & { code?: string };
    error.code = "INVALID_ARGUMENT";
    throw error;
  }
  const requested = typeof opts.top_n === "number" && Number.isFinite(opts.top_n) ? Math.floor(opts.top_n) : detail === "full" ? 15 : 5;
  const topN = Math.max(1, Math.min(50, requested));
  const stat = await stats(), { memory, swap } = collectMemoryAndSwap(), cpu = collectCpu(stat);
  const [disks, gpu, allProcesses] = await Promise.all([
    collectDisks(stat), collectGpu(), collectProcesses(memory.total_bytes > 0 ? memory.total_bytes : null),
  ]);
  const sortedCpu = [...allProcesses].sort((a, b) => b.cpu_percent - a.cpu_percent || b.memory_kb - a.memory_kb);
  const sortedMem = [...allProcesses].sort((a, b) => b.memory_kb - a.memory_kb || b.cpu_percent - a.cpu_percent);
  return {
    host: {
      hostname: os.hostname(), os: `${os.type()} ${os.release()}`.trim(), platform: process.platform, release: os.release(), arch: os.arch(),
      environment: env.environment, is_wsl: env.isWsl, wsl_distro: env.wslDistro, uptime_seconds: Math.round(os.uptime()),
      scope_note: env.isWsl
        ? "Metrics describe the local WSL Linux guest only. Windows host CPU, RAM, disks and GPU are not included."
        : "Metrics describe local host resources only.",
    },
    cpu, memory, swap, disks, gpu,
    top_cpu_processes: sortedCpu.slice(0, topN), top_memory_processes: sortedMem.slice(0, topN),
    warnings: buildWarnings(memory, swap, cpu, disks),
  };
}
