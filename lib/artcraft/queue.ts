// Single-active-job ArtCraft queue, process-tree supervisor, and scrubbed-env runner.
import { execFile, spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { buildLimitedSpawn, measureMemoryBudget, MIN_WORKER_FLOOR_MIB, sampleProcessTreeRssMiB, WORKER_HARD_CAP_MIB } from "./memory-budget";
import { atomicWriteJson, ensureArtCraftDirs, isPathInside } from "./paths";
import { processGroupRuns } from "./process-group";
import type { ArtCraftJobRecord } from "./types";
const execFileAsync = promisify(execFile);
const DEFAULT_MAX_OUTPUT = 256 * 1024, DEFAULT_TIMEOUT_MS = 60_000, KILL_GRACE_MS = 400, LOCK_STALE_MS = 30 * 60_000, LOCK_WAIT_MAX_MS = 120_000, LOCK_POLL_MS = 40;
const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });
const nowIso = (): string => new Date().toISOString();
const writeChains = new Map<string, Promise<unknown>>(), executionTails = new Map<string, Promise<unknown>>();
function enqueueWrite<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (writeChains.get(key) ?? Promise.resolve()).then(task, task); writeChains.set(key, next.then(() => {}, () => {})); return next;
}
function runSerialized<T>(key: string, task: () => Promise<T>): Promise<T> {
  const next = (executionTails.get(key) ?? Promise.resolve()).then(task, task); executionTails.set(key, next.then(() => {}, () => {})); return next;
}
export function minimalArtCraftEnv(stagingDir: string): Record<string, string> {
  return { PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin", HOME: stagingDir, TMPDIR: stagingDir, LANG: "C.UTF-8", NO_COLOR: "1" };
}
function systemdBusEnv(base: Record<string, string>): Record<string, string> {
  const uid = typeof process.getuid === "function" ? process.getuid() : 1000;
  return {
    ...base,
    XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR || `/run/user/${uid}`,
    ...(process.env.DBUS_SESSION_BUS_ADDRESS ? { DBUS_SESSION_BUS_ADDRESS: process.env.DBUS_SESSION_BUS_ADDRESS } : {}),
  };
}
const errCode = (err: unknown): string => (err as NodeJS.ErrnoException).code ?? "";
const isPidAlive = (pid: number): boolean => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0); return true; } catch (err) { return errCode(err) === "EPERM"; } };
/** A pid read back from disk may belong to somebody else by now. Workers are started
 *  in their own staging directory, so the kernel's cwd link tells them apart. */
const isOwnWorker = async (pid: number, stagingDir: string): Promise<boolean> => {
  if (!isPidAlive(pid)) return false;
  const [cwd, expected] = await Promise.all([fs.readlink(`/proc/${pid}/cwd`).catch(() => null), fs.realpath(stagingDir).catch(() => null)]);
  return cwd !== null && cwd === expected;
};
interface JobsFile { schemaVersion: 1; updatedAt: string; jobs: Record<string, ArtCraftJobRecord>; } interface LockInfo { pid: number; jobId: string; acquiredAt: string; }
interface QueueOptions { rootDir?: string; maxOutputBytes?: number; } interface HookResult { artifacts?: ArtCraftJobRecord["artifacts"]; outputPath?: string; result?: Record<string, unknown>; }
interface EnqueueSpec { job: ArtCraftJobRecord; binaryPath: string; argv: string[]; timeoutMs?: number; limitMiB?: number; allowUnguardedMemory?: boolean; forceHardLimitAvailable?: boolean; onBeforePublish?: (stagingDir: string) => Promise<HookResult>; } interface ActiveEntry { pid: number; unitName?: string; cancelRequested: boolean; done: Promise<void>; }
async function readJobsFile(dirs: { jobsStateFile: string }): Promise<Record<string, ArtCraftJobRecord>> {
  try { const raw = JSON.parse(await fs.readFile(dirs.jobsStateFile, "utf8")) as Partial<JobsFile> | null; return raw && typeof raw === "object" && raw.jobs && typeof raw.jobs === "object" ? raw.jobs : {}; } catch { return {}; }
}
function persistJob(dirs: { jobsStateFile: string }, job: ArtCraftJobRecord): Promise<void> {
  return enqueueWrite(dirs.jobsStateFile, async () => {
    const jobs = await readJobsFile(dirs); jobs[job.id] = job;
    await atomicWriteJson(dirs.jobsStateFile, { schemaVersion: 1, updatedAt: nowIso(), jobs } satisfies JobsFile);
  });
}
const readLock = async (lockFile: string): Promise<LockInfo | null> => { try { return JSON.parse(await fs.readFile(lockFile, "utf8")) as LockInfo; } catch { return null; } };
const lockIsStale = (info: LockInfo | null): boolean => { if (!info || !isPidAlive(Number(info.pid))) return true; const at = Date.parse(info.acquiredAt); return !Number.isFinite(at) || Date.now() - at > LOCK_STALE_MS; };
async function acquireLock(lockFile: string, jobId: string): Promise<() => Promise<void>> {
  const started = Date.now();
  while (true) {
    try {
      const handle = await fs.open(lockFile, "wx", 0o600);
      try { await handle.writeFile(JSON.stringify({ pid: process.pid, jobId, acquiredAt: nowIso() } satisfies LockInfo)); } finally { await handle.close(); }
      return async () => { const info = await readLock(lockFile); if (info && info.pid === process.pid && info.jobId === jobId) await fs.unlink(lockFile).catch(() => {}); };
    } catch (err) {
      if (errCode(err) !== "EEXIST") throw err;
      if (lockIsStale(await readLock(lockFile))) { await fs.unlink(lockFile).catch(() => {}); continue; }
      if (Date.now() - started > LOCK_WAIT_MAX_MS) throw new Error("ArtCraft queue lock wait timeout");
      await sleep(LOCK_POLL_MS);
    }
  }
}
async function killProcessTree(pid: number, unitName: string | undefined): Promise<void> {
  if (unitName) await execFileAsync("systemctl", ["--user", "kill", unitName]).catch(() => {}); if (pid > 0) { try { process.kill(-pid, "SIGTERM"); } catch { /* gone */ } try { process.kill(pid, "SIGTERM"); } catch { /* gone */ } }
  await sleep(KILL_GRACE_MS);
  if (unitName) await execFileAsync("systemctl", ["--user", "kill", unitName]).catch(() => {}); if (pid > 0) { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } try { process.kill(pid, "SIGKILL"); } catch { /* gone */ } }
}
async function reapProcessGroup(pid: number, unitName: string | undefined): Promise<boolean> {
  if (unitName) await execFileAsync("systemctl", ["--user", "kill", unitName]).catch(() => {}); if (pid > 0) { try { process.kill(-pid, "SIGKILL"); } catch { /* gone */ } }
  for (let i = 0; i < 25; i += 1) { if (!(await processGroupRuns(pid))) return true; await sleep(20); } return !(await processGroupRuns(pid));
}
export function createArtCraftQueue(opts: QueueOptions = {}) {
  const maxOutputBytes = opts.maxOutputBytes ?? DEFAULT_MAX_OUTPUT;
  const active = new Map<string, ActiveEntry>();
  async function recoverCrashedJobs(): Promise<number> {
    const dirs = await ensureArtCraftDirs(opts.rootDir); let count = 0;
    await enqueueWrite(dirs.jobsStateFile, async () => {
      const jobs = await readJobsFile(dirs);
      for (const job of Object.values(jobs)) {
        if (job.status !== "running" && job.status !== "queued") continue;
        if (job.status === "running" && job.pid && await isOwnWorker(job.pid, path.join(dirs.staging, job.id))) continue;
        jobs[job.id] = { ...job, status: "failed", errorCode: "CRASH_RECOVERED", errorMessage: "Recovered after worker crash", finishedAt: nowIso(), progressMessage: "Failed: CRASH_RECOVERED" }; count += 1;
      }
      if (count > 0) await atomicWriteJson(dirs.jobsStateFile, { schemaVersion: 1, updatedAt: nowIso(), jobs } satisfies JobsFile);
    });
    const lockExists = await fs.access(dirs.lockFile).then(() => true).catch(() => false);
    if (lockExists && lockIsStale(await readLock(dirs.lockFile))) await fs.unlink(dirs.lockFile).catch(() => {});
    return count;
  }
  async function listJobs(scope: { tenantId?: string; projectId?: string } = {}): Promise<ArtCraftJobRecord[]> {
    const jobs = await readJobsFile(await ensureArtCraftDirs(opts.rootDir));
    return Object.values(jobs).filter((j) => (!scope.tenantId || j.tenantId === scope.tenantId) && (!scope.projectId || j.projectId === scope.projectId)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
  async function getJob(id: string): Promise<ArtCraftJobRecord | null> { return (await readJobsFile(await ensureArtCraftDirs(opts.rootDir)))[id] ?? null; }
  async function cancelJob(id: string): Promise<{ cancelled: boolean; job: ArtCraftJobRecord | null }> {
    const dirs = await ensureArtCraftDirs(opts.rootDir);
    const job = (await readJobsFile(dirs))[id]; if (!job) return { cancelled: false, job: null };
    if (job.status === "queued") { const updated: ArtCraftJobRecord = { ...job, status: "cancelled", finishedAt: nowIso(), progressMessage: "Cancelled" }; await persistJob(dirs, updated); return { cancelled: true, job: updated }; }
    if (job.status !== "running") return { cancelled: false, job };
    const entry = active.get(id);
    if (entry) { entry.cancelRequested = true; await killProcessTree(entry.pid, entry.unitName); await Promise.race([entry.done, sleep(3_000)]); return { cancelled: true, job: (await readJobsFile(dirs))[id] ?? null }; }
    if (job.pid && await isOwnWorker(job.pid, path.join(dirs.staging, job.id))) await killProcessTree(job.pid, undefined);
    const updated: ArtCraftJobRecord = { ...job, status: "cancelled", finishedAt: nowIso(), progressMessage: "Cancelled" }; await persistJob(dirs, updated); return { cancelled: true, job: updated };
  }
  async function enqueueAndRun(spec: EnqueueSpec): Promise<ArtCraftJobRecord> {
    const dirs = await ensureArtCraftDirs(opts.rootDir);
    const baseJob: ArtCraftJobRecord = { ...spec.job, status: "queued", progress: 0, progressMessage: "Queued", errorCode: undefined, errorMessage: undefined };
    const dedupe = (jobs: Record<string, ArtCraftJobRecord>): ArtCraftJobRecord | null => (!baseJob.idempotencyKey ? null : Object.values(jobs).find((j) => j.idempotencyKey === baseJob.idempotencyKey && j.tenantId === baseJob.tenantId && j.projectId === baseJob.projectId && j.status !== "failed" && !(j.id === baseJob.id && j.status === "queued")) ?? null);
    const preExisting = dedupe(await readJobsFile(dirs)); if (preExisting) return preExisting;
    await persistJob(dirs, baseJob);
    return runSerialized(dirs.lockFile, async () => {
      const release = await acquireLock(dirs.lockFile, baseJob.id);
      try {
        const existing = dedupe(await readJobsFile(dirs)); if (existing) return existing;
        const queuedCurrent = (await readJobsFile(dirs))[baseJob.id]; if (queuedCurrent?.status === "cancelled") return queuedCurrent;
        const measurement = await measureMemoryBudget({ forceHardLimitAvailable: spec.forceHardLimitAvailable });
        if (!spec.allowUnguardedMemory && !measurement.admissible) {
          const blocked: ArtCraftJobRecord = { ...baseJob, status: "blocked", errorCode: "MEMORY_BUDGET_BLOCKED", errorMessage: measurement.blockReason ?? "Insufficient memory budget", progressMessage: "Blocked: MEMORY_BUDGET_BLOCKED", finishedAt: nowIso() }; await persistJob(dirs, blocked); return blocked;
        }
        const stagingDir = path.join(dirs.staging, baseJob.id);
        if (!isPathInside(stagingDir, dirs.staging)) throw new Error(`Unsafe job id for staging: ${baseJob.id}`);
        await fs.mkdir(stagingDir, { recursive: true, mode: 0o700 });
        const defaultLimit = measurement.availableWorkerMiB >= MIN_WORKER_FLOOR_MIB ? Math.min(measurement.availableWorkerMiB, WORKER_HARD_CAP_MIB) : WORKER_HARD_CAP_MIB;
        const limitMiB = Math.max(1, Math.floor(spec.limitMiB ?? defaultLimit));
        const childEnv = minimalArtCraftEnv(stagingDir);
        const spawnSpec = buildLimitedSpawn(spec.binaryPath, spec.argv, limitMiB, measurement.hardLimitAvailable, childEnv);
        const launchEnv = spawnSpec.mechanism === "systemd-cgroup-v2" ? systemdBusEnv(childEnv) : childEnv;
        const before = await sampleProcessTreeRssMiB(process.pid);
        const startedMs = Date.now(), timeoutMs = spec.timeoutMs ?? DEFAULT_TIMEOUT_MS;
        const running: ArtCraftJobRecord = {
          ...baseJob, status: "running", startedAt: new Date(startedMs).toISOString(), progress: 1, progressMessage: "Running", pid: null,
          memory: { beforeMiB: before.rssMiB, peakMiB: before.rssMiB, afterMiB: before.rssMiB, limitMiB, mechanism: spawnSpec.mechanism, durationMs: 0, childCountPeak: before.procCount, reapedCleanly: false },
        };
        await persistJob(dirs, running);
        let stdout = "", stderr = "", capturedBytes = 0;
        const append = (chunk: Buffer, toErr: boolean): void => { const remaining = maxOutputBytes - capturedBytes; if (remaining <= 0) return; const slice = chunk.subarray(0, Math.min(chunk.length, remaining)); capturedBytes += slice.length; if (toErr) stderr += slice.toString("utf8"); else stdout += slice.toString("utf8"); };
        let child: ReturnType<typeof spawn>;
        try {
          child = spawn(spawnSpec.cmd, spawnSpec.args, { shell: false, detached: true, cwd: stagingDir, env: launchEnv, stdio: ["ignore", "pipe", "pipe"] });
        } catch (err) {
          const failed: ArtCraftJobRecord = { ...running, status: "failed", errorCode: "SPAWN_FAILED", errorMessage: err instanceof Error ? err.message : String(err), finishedAt: nowIso(), progressMessage: "Failed: SPAWN_FAILED" };
          await persistJob(dirs, failed); return failed;
        }
        // Before the first await: a worker can exit, or fail to start, while its state is being stored.
        if (child.stdout) child.stdout.on("data", (chunk: Buffer) => append(chunk, false)); if (child.stderr) child.stderr.on("data", (chunk: Buffer) => append(chunk, true));
        let spawnError: Error | null = null;
        const exited = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve) => {
          let settled = false;
          const finish = (code: number | null, signal: NodeJS.Signals | null): void => { if (!settled) { settled = true; resolve({ code, signal }); } };
          child.once("error", (err: Error) => { spawnError = err; finish(null, null); }); child.once("close", (code: number | null, signal: NodeJS.Signals | null) => finish(code, signal));
        });
        const pid = child.pid ?? 0, unitName = spawnSpec.unitName;
        let resolveDone: () => void = () => {}; const done = new Promise<void>((resolve) => { resolveDone = resolve; });
        const entry: ActiveEntry = { pid, unitName, cancelRequested: false, done };
        active.set(baseJob.id, entry); running.pid = pid || null; await persistJob(dirs, running);
        let childPeakRss = 0, childPeakCount = 0;
        const sample = async (): Promise<void> => { if (pid <= 0) return; const tree = await sampleProcessTreeRssMiB(pid); if (tree.rssMiB > childPeakRss) childPeakRss = tree.rssMiB; if (tree.procCount > childPeakCount) childPeakCount = tree.procCount; };
        const sampleTimer = setInterval(() => { void sample(); }, 80);
        let timedOut = false;
        const timeoutTimer = setTimeout(() => { timedOut = true; void killProcessTree(pid, unitName); }, timeoutMs);
        const exit = await exited;
        clearInterval(sampleTimer); clearTimeout(timeoutTimer); await sample();
        const reapedCleanly = await reapProcessGroup(pid, unitName);
        const after = await sampleProcessTreeRssMiB(process.pid);
        const stored = (await readJobsFile(dirs))[baseJob.id];
        const cancelled = entry.cancelRequested || stored?.status === "cancelled";
        const memory = { beforeMiB: before.rssMiB, peakMiB: Math.max(before.rssMiB, childPeakRss, after.rssMiB), afterMiB: after.rssMiB, limitMiB, mechanism: spawnSpec.mechanism, durationMs: Date.now() - startedMs, childCountPeak: Math.max(childPeakCount, pid > 0 ? 1 : 0), reapedCleanly };
        let finalJob: ArtCraftJobRecord = { ...running, pid: pid || null, exitCode: exit.code, finishedAt: nowIso(), memory };
        if (cancelled) finalJob = { ...finalJob, status: "cancelled", progressMessage: "Cancelled" };
        else if (timedOut) finalJob = { ...finalJob, status: "failed", errorCode: "TIMEOUT", errorMessage: `Job exceeded timeout of ${timeoutMs} ms`, progressMessage: "Failed: TIMEOUT" };
        else if (spawnError) finalJob = { ...finalJob, status: "failed", errorCode: "SPAWN_FAILED", errorMessage: (spawnError as Error).message, progressMessage: "Failed: SPAWN_FAILED" };
        else if (exit.code !== 0) {
          const oomKilled = exit.signal === "SIGKILL" && spawnSpec.mechanism !== "none";
          const codeName = oomKilled ? "OOM_KILLED" : "NON_ZERO_EXIT"; const detail = oomKilled ? "Killed by memory hard limit" : `Exited with ${exit.code ?? exit.signal}`;
          finalJob = { ...finalJob, status: "failed", errorCode: codeName, errorMessage: `${detail}${stderr ? `: ${stderr.slice(-512)}` : ""}`, progressMessage: `Failed: ${codeName}`, memory: { ...memory, oomKilled } };
        } else {
          try {
            const hook = spec.onBeforePublish ? await spec.onBeforePublish(stagingDir) : {};
            finalJob = { ...finalJob, status: "completed", progress: 100, progressMessage: "Completed", artifacts: hook.artifacts, outputPath: hook.outputPath ?? finalJob.outputPath, result: { ...(hook.result ?? {}), ...(capturedBytes >= maxOutputBytes ? { outputTruncated: true } : {}), ...(stdout ? { stdoutTail: stdout.slice(-2048) } : {}) } };
          } catch (err) {
            finalJob = { ...finalJob, status: "failed", errorCode: "PUBLISH_FAILED", errorMessage: err instanceof Error ? err.message : String(err), progressMessage: "Failed: PUBLISH_FAILED" };
          }
        }
        await persistJob(dirs, finalJob); active.delete(baseJob.id); resolveDone(); return finalJob;
      } finally { await release(); }
    });
  }
  return { recoverCrashedJobs, listJobs, getJob, cancelJob, enqueueAndRun };
}
