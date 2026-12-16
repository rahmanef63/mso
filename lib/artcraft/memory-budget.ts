// RAM budget measurement and cgroup v2 hard-limit spawn wrapping for ArtCraft jobs.
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { listArtCraftApps } from "./manifest";
import type { MemoryMeasurement } from "./types";
const execFileAsync = promisify(execFile);
export const COMBINED_RAM_CAP_MIB = 2048;
export const WORKER_HARD_CAP_MIB = 700;
export const OS_RESERVE_MIB = 256;
export const MIN_WORKER_FLOOR_MIB = 128;
const BYTES_PER_MIB = 1024 * 1024;
const PROBE_TTL_MS = 30_000;
const PROBE_TIMEOUT_MS = 3_000;
const CGROUP_ROOT = "/sys/fs/cgroup";
const ARTCRAFT_BINARY_NAMES = new Set(listArtCraftApps().map((app) => app.binaryName));
let probeCache: { value: boolean; at: number } | null = null;
const roundMiB = (value: number): number => Math.round(value * 1000) / 1000;
async function runText(cmd: string, args: readonly string[], timeout = 5_000): Promise<string> {
  const { stdout } = await execFileAsync(cmd, [...args], { timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true });
  return String(stdout ?? "");
}
async function readTrimmed(filePath: string): Promise<string | null> {
  try { return (await fs.readFile(filePath, "utf8")).trim(); } catch { return null; }
}
export async function probeCgroupHardLimit(): Promise<boolean> {
  const now = Date.now();
  if (probeCache && now - probeCache.at < PROBE_TTL_MS) return probeCache.value;
  let value = false;
  try {
    await runText("systemd-run", ["--user", "--scope", "-p", "MemoryMax=64M", "true"], PROBE_TIMEOUT_MS);
    value = true;
  } catch { value = false; }
  probeCache = { value, at: now };
  return value;
}
function matchesArtCraftBinary(comm: string): boolean {
  if (ARTCRAFT_BINARY_NAMES.has(comm)) return true;
  if (comm.length < 15) return false;
  for (const name of ARTCRAFT_BINARY_NAMES) {
    if (name.length > 15 && name.startsWith(comm)) return true;
  }
  return false;
}
export async function findIdleArtcraftPids(): Promise<number[]> {
  const pids: number[] = [];
  let output = "";
  try { output = await runText("ps", ["-eo", "pid,comm"]); } catch { return pids; }
  for (const line of output.split("\n").slice(1)) {
    const match = line.trim().match(/^(\d+)\s+(.+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isInteger(pid) || pid === process.pid) continue;
    if (matchesArtCraftBinary(match[2].trim())) pids.push(pid);
  }
  return pids;
}
export async function measureMsoBaselineRssMiB(): Promise<number> {
  const byPid = new Map<number, number>();
  try {
    const output = await runText("ps", ["-eo", "pid,rss,args"]);
    const pattern = /(?:^|[\\/\s])(server\.mjs|pty-host\.mjs|mso-shell-host)(?:\s|$)/;
    for (const line of output.split("\n").slice(1)) {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/);
      if (!match) continue;
      const pid = Number(match[1]);
      const rssKib = Number(match[2]);
      if (!Number.isInteger(pid) || !Number.isFinite(rssKib) || !pattern.test(match[3])) continue;
      byPid.set(pid, rssKib);
    }
  } catch { /* fall through to current process */ }
  if (!byPid.has(process.pid)) {
    const status = await readTrimmed("/proc/self/status");
    const vmRss = status?.match(/^VmRSS:\s+(\d+)\s+kB$/m);
    byPid.set(process.pid, vmRss ? Number(vmRss[1]) : 0);
  }
  let totalKib = 0;
  for (const rssKib of byPid.values()) totalKib += rssKib;
  return roundMiB(totalKib / 1024);
}
async function readHostMemoryMiB(): Promise<{ totalMiB: number; availableMiB: number }> {
  const meminfo = await readTrimmed("/proc/meminfo");
  const totalKb = Number(meminfo?.match(/^MemTotal:\s+(\d+)\s+kB$/m)?.[1] ?? 0);
  const availKb = Number(meminfo?.match(/^MemAvailable:\s+(\d+)\s+kB$/m)?.[1] ?? 0);
  return { totalMiB: roundMiB(totalKb / 1024), availableMiB: roundMiB(availKb / 1024) };
}

async function readCgroupV2(): Promise<{ currentMiB: number | null; maxMiB: number | null }> {
  const cgroup = await readTrimmed("/proc/self/cgroup");
  const line = cgroup?.split("\n").find((row) => row.startsWith("0::"));
  if (!line) return { currentMiB: null, maxMiB: null };
  let dir = path.normalize(path.join(CGROUP_ROOT, line.slice(3).trim() || "/"));
  if (!dir.startsWith(CGROUP_ROOT)) dir = CGROUP_ROOT;
  let currentMiB: number | null = null;
  const currentRaw = await readTrimmed(path.join(dir, "memory.current"));
  if (currentRaw !== null && Number.isFinite(Number(currentRaw))) currentMiB = roundMiB(Number(currentRaw) / BYTES_PER_MIB);
  let maxMiB: number | null = null;
  while (true) {
    const raw = await readTrimmed(path.join(dir, "memory.max"));
    if (raw !== null && raw !== "max" && Number.isFinite(Number(raw))) {
      const mib = Number(raw) / BYTES_PER_MIB;
      maxMiB = maxMiB === null ? mib : Math.min(maxMiB, mib);
    }
    if (dir === CGROUP_ROOT) break;
    const parent = path.dirname(dir);
    if (parent === dir || !parent.startsWith(CGROUP_ROOT)) break;
    dir = parent;
  }
  return { currentMiB, maxMiB: maxMiB === null ? null : roundMiB(maxMiB) };
}

export async function measureMemoryBudget(opts: {
  forceHardLimitAvailable?: boolean;
  combinedCapMiB?: number;
  workerCapMiB?: number;
} = {}): Promise<MemoryMeasurement> {
  const combinedCapMiB = opts.combinedCapMiB ?? COMBINED_RAM_CAP_MIB;
  const workerMaxCapMiB = opts.workerCapMiB ?? WORKER_HARD_CAP_MIB;
  const host = await readHostMemoryMiB();
  const cgroup = await readCgroupV2();
  const msoBaselineRssMiB = await measureMsoBaselineRssMiB();
  const idleArtcraftPids = await findIdleArtcraftPids();
  const effectiveCombinedCap = Math.min(combinedCapMiB, host.totalMiB, cgroup.maxMiB ?? Number.POSITIVE_INFINITY);
  const remainingCombinedBudget = Math.max(0, effectiveCombinedCap - msoBaselineRssMiB);
  const hostAvailableHeadroom = Math.max(0, host.availableMiB - OS_RESERVE_MIB);
  const cgroupHeadroomMiB = cgroup.maxMiB !== null && cgroup.currentMiB !== null
    ? Math.max(0, cgroup.maxMiB - cgroup.currentMiB - OS_RESERVE_MIB)
    : null;
  const availableWorkerMiB = Math.floor(Math.min(
    workerMaxCapMiB, remainingCombinedBudget, hostAvailableHeadroom, cgroupHeadroomMiB ?? Number.POSITIVE_INFINITY,
  ));
  const hardLimitAvailable = opts.forceHardLimitAvailable ?? (await probeCgroupHardLimit());
  const admissible = hardLimitAvailable && availableWorkerMiB >= MIN_WORKER_FLOOR_MIB;
  const reasons: string[] = [];
  if (!hardLimitAvailable) {
    reasons.push("Cgroup v2 MemoryMax hard limit is unavailable via systemd-run --user; RAM cannot be guaranteed.");
    reasons.push("Enable a systemd user session with delegated cgroup v2 or use an authorized WSL worker.");
  }
  if (availableWorkerMiB < MIN_WORKER_FLOOR_MIB) {
    reasons.push(`Insufficient RAM headroom: ${availableWorkerMiB} MiB available, minimum ${MIN_WORKER_FLOOR_MIB} MiB.`);
    reasons.push("Lower preview resolution or use an authorized WSL worker.");
  }
  return {
    timestamp: new Date().toISOString(),
    combinedCapMiB, workerMaxCapMiB,
    hostTotalMiB: host.totalMiB, hostAvailableMiB: host.availableMiB, osReserveMiB: OS_RESERVE_MIB,
    msoBaselineRssMiB,
    cgroupCurrentMiB: cgroup.currentMiB, cgroupMaxMiB: cgroup.maxMiB, cgroupHeadroomMiB,
    availableWorkerMiB,
    hardLimitMechanism: hardLimitAvailable ? "systemd-cgroup-v2" : "none",
    hardLimitAvailable, idleArtcraftPids, admissible,
    blockReason: admissible ? undefined : reasons.join(" "),
  };
}

export interface LimitedSpawnSpec {
  cmd: string;
  args: string[];
  unitName?: string;
  mechanism: "systemd-cgroup-v2" | "none";
}

export function buildLimitedSpawn(
  binary: string,
  argv: readonly string[],
  limitMiB: number,
  useHardLimit: boolean,
  childEnv?: Record<string, string>,
): LimitedSpawnSpec {
  if (!useHardLimit) return { cmd: binary, args: [...argv], mechanism: "none" };
  const suffix = `${process.pid}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const unitName = `mso-artcraft-${suffix}`;
  const limited = Math.max(1, Math.floor(limitMiB));
  const envArgs = childEnv ? ["/usr/bin/env", "-i", ...Object.entries(childEnv).map(([k, v]) => `${k}=${v}`)] : [];
  const args = [
    "--user", "--scope", "--quiet", "--collect", `--unit=${unitName}`,
    "-p", `MemoryMax=${limited}M`, "-p", "MemorySwapMax=0", "-p", "TasksMax=64",
    "--", ...envArgs, binary, ...argv,
  ];
  return { cmd: "systemd-run", args, unitName, mechanism: "systemd-cgroup-v2" };
}

export async function sampleProcessTreeRssMiB(rootPid: number): Promise<{ rssMiB: number; procCount: number }> {
  if (!Number.isInteger(rootPid) || rootPid <= 0) return { rssMiB: 0, procCount: 0 };
  let output = "";
  try { output = await runText("ps", ["-eo", "pid,ppid,rss"]); } catch { return { rssMiB: 0, procCount: 0 }; }
  const rows = new Map<number, { ppid: number; rssKib: number }>();
  const children = new Map<number, number[]>();
  for (const line of output.split("\n").slice(1)) {
    const match = line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)$/);
    if (!match) continue;
    const pid = Number(match[1]);
    const ppid = Number(match[2]);
    const rssKib = Number(match[3]);
    if (!Number.isInteger(pid) || !Number.isFinite(rssKib)) continue;
    rows.set(pid, { ppid, rssKib });
    if (!children.has(ppid)) children.set(ppid, []);
    children.get(ppid)!.push(pid);
  }
  if (!rows.has(rootPid)) return { rssMiB: 0, procCount: 0 };
  const stack = [rootPid];
  const seen = new Set<number>();
  let totalKib = 0;
  let procCount = 0;
  while (stack.length > 0) {
    const pid = stack.pop()!;
    if (seen.has(pid)) continue;
    seen.add(pid);
    const row = rows.get(pid);
    if (!row) continue;
    totalKib += row.rssKib;
    procCount += 1;
    for (const child of children.get(pid) ?? []) stack.push(child);
  }
  return { rssMiB: roundMiB(totalKib / 1024), procCount };
}
