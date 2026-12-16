import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildLimitedSpawn, measureMemoryBudget } from "./memory-budget";
import { ensureArtCraftDirs } from "./paths";
import { createArtCraftQueue, minimalArtCraftEnv } from "./queue";
import type { ArtCraftJobRecord } from "./types";

const roots: string[] = [];
async function tempRoot(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "artcraft-queue-"));
  roots.push(dir);
  return dir;
}
function makeJob(id: string, extra: Partial<ArtCraftJobRecord> = {}): ArtCraftJobRecord {
  return {
    id, status: "queued", engine: "artcraft", appId: "test", toolVersion: "0", action: "inspect",
    tenantId: "tenant-1", projectId: "project-1", actor: "test", progress: 0, progressMessage: "Queued",
    reason: "test", createdAt: new Date().toISOString(), ...extra,
  };
}
const sleep = (ms: number): Promise<void> => new Promise((r) => { setTimeout(r, ms); });
function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch (err) { return (err as NodeJS.ErrnoException).code === "EPERM"; }
}
async function waitFor<T>(probe: () => Promise<T | null> | T | null, timeoutMs = 5000): Promise<T> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const value = await probe();
    if (value) return value;
    await sleep(40);
  }
  throw new Error("waitFor timed out");
}
async function waitDead(pid: number, timeoutMs = 2000): Promise<void> {
  await waitFor(() => (pidAlive(pid) ? null : true), timeoutMs);
}
afterAll(async () => {
  await Promise.all(roots.map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

describe("memory-budget", () => {
  it("measures real memory, caps worker at 700 MiB, and blocks without a hard limit", async () => {
    const measurement = await measureMemoryBudget({ forceHardLimitAvailable: true });
    expect(measurement.hostTotalMiB).toBeGreaterThan(0);
    expect(measurement.combinedCapMiB).toBe(2048);
    expect(measurement.osReserveMiB).toBe(256);
    expect(measurement.availableWorkerMiB).toBeGreaterThanOrEqual(0);
    expect(measurement.availableWorkerMiB).toBeLessThanOrEqual(700);
    expect(measurement.workerMaxCapMiB).toBe(700);
    expect(Array.isArray(measurement.idleArtcraftPids)).toBe(true);
    expect(measurement.msoBaselineRssMiB).toBeGreaterThan(0);
    expect(measurement.hardLimitAvailable).toBe(true);
    expect(measurement.hardLimitMechanism).toBe("systemd-cgroup-v2");
    expect(measurement.admissible).toBe(measurement.availableWorkerMiB >= 128);
    const restricted = await measureMemoryBudget({ forceHardLimitAvailable: false });
    expect(restricted.admissible).toBe(false);
    expect(restricted.hardLimitAvailable).toBe(false);
    expect(restricted.hardLimitMechanism).toBe("none");
    expect(restricted.blockReason).toMatch(/hard limit/i);
    const wrapped = buildLimitedSpawn("/usr/bin/echo", ["hello"], 222, true);
    expect(wrapped.cmd).toBe("systemd-run");
    expect(wrapped.mechanism).toBe("systemd-cgroup-v2");
    expect(wrapped.unitName).toMatch(/^mso-artcraft-/);
    expect(wrapped.args).toContain(`--unit=${wrapped.unitName}`);
    expect(wrapped.args).toContain("MemoryMax=222M");
    expect(wrapped.args).toContain("MemorySwapMax=0");
    expect(wrapped.args).toContain("TasksMax=64");
    expect(wrapped.args.slice(-3)).toEqual(["--", "/usr/bin/echo", "hello"]);
    expect(buildLimitedSpawn("/usr/bin/echo", ["hello"], 222, false)).toEqual({ cmd: "/usr/bin/echo", args: ["hello"], mechanism: "none" });
  });
});

describe("queue", () => {
  it("blocks execution without a hard limit unless allowUnguardedMemory is set", async () => {
    const root = await tempRoot();
    const queue = createArtCraftQueue({ rootDir: root });
    const marker = path.join(root, "blocked.txt");
    const job = await queue.enqueueAndRun({
      job: makeJob("blocked-1"), binaryPath: process.execPath,
      argv: ["-e", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran")`],
      forceHardLimitAvailable: false,
    });
    expect(job.status).toBe("blocked");
    expect(job.errorCode).toBe("MEMORY_BUDGET_BLOCKED");
    expect(job.errorMessage).toMatch(/hard limit/i);
    await expect(fs.stat(marker)).rejects.toThrow();
  });

  it("serializes concurrent jobs strictly one at a time", async () => {
    const root = await tempRoot();
    const queue = createArtCraftQueue({ rootDir: root });
    const marker = path.join(root, "order.log");
    const script = `const fs=require("node:fs");fs.appendFileSync(process.argv[1],"START "+Date.now()+"\\n");Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,250);fs.appendFileSync(process.argv[1],"END "+Date.now()+"\\n");`;
    const spec = (id: string) => ({ job: makeJob(id), binaryPath: process.execPath, argv: ["-e", script, marker], allowUnguardedMemory: true, forceHardLimitAvailable: false });
    const [first, second] = await Promise.all([queue.enqueueAndRun(spec("serial-1")), queue.enqueueAndRun(spec("serial-2"))]);
    expect(first.status).toBe("completed");
    expect(second.status).toBe("completed");
    expect(first.memory?.reapedCleanly).toBe(true);
    const lines = (await fs.readFile(marker, "utf8")).trim().split("\n");
    expect(lines).toHaveLength(4);
    const stamps = lines.map((line) => { const [kind, ms] = line.split(" "); return { kind, ms: Number(ms) }; });
    expect(stamps.map((s) => s.kind)).toEqual(["START", "END", "START", "END"]);
    expect(stamps[1].ms).toBeLessThanOrEqual(stamps[2].ms);
    const listed = await queue.listJobs({ tenantId: "tenant-1", projectId: "project-1" });
    expect(listed).toHaveLength(2);
  });

  it("deduplicates idempotency keys without spawning twice", async () => {
    const root = await tempRoot();
    const queue = createArtCraftQueue({ rootDir: root });
    const marker = path.join(root, "runs.log");
    const script = `require("node:fs").appendFileSync(process.argv[1],"RUN\\n")`;
    const base = { binaryPath: process.execPath, argv: ["-e", script, marker], allowUnguardedMemory: true, forceHardLimitAvailable: false };
    const first = await queue.enqueueAndRun({ ...base, job: makeJob("idem-1", { idempotencyKey: "same-key" }) });
    const second = await queue.enqueueAndRun({ ...base, job: makeJob("idem-2", { idempotencyKey: "same-key" }) });
    expect(first.status).toBe("completed");
    expect(second.id).toBe("idem-1");
    expect(second.status).toBe("completed");
    expect((await fs.readFile(marker, "utf8")).trim().split("\n")).toHaveLength(1);
    expect(await queue.getJob("idem-2")).toBeNull();
  });

  it("cancels a running job and kills the whole process tree", async () => {
    const root = await tempRoot();
    const queue = createArtCraftQueue({ rootDir: root });
    const marker = path.join(root, "pids.json");
    const script = `const {spawn}=require("node:child_process");const fs=require("node:fs");const child=spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"});fs.writeFileSync(process.argv[1],JSON.stringify({parent:process.pid,child:child.pid}));setInterval(()=>{},1000);`;
    const runningPromise = queue.enqueueAndRun({ job: makeJob("cancel-1"), binaryPath: process.execPath, argv: ["-e", script, marker], allowUnguardedMemory: true, forceHardLimitAvailable: false, timeoutMs: 10000 });
    const pids = await waitFor(async () => { try { return JSON.parse(await fs.readFile(marker, "utf8")) as { parent: number; child: number }; } catch { return null; } });
    const cancelled = await queue.cancelJob("cancel-1");
    const finished = await runningPromise;
    expect(cancelled.cancelled).toBe(true);
    expect(cancelled.job?.status).toBe("cancelled");
    expect(finished.status).toBe("cancelled");
    expect(finished.memory?.reapedCleanly).toBe(true);
    await waitDead(pids.parent);
    await waitDead(pids.child);
    expect(pidAlive(pids.parent)).toBe(false);
    expect(pidAlive(pids.child)).toBe(false);
  });

  it("times out a hung job and reports TIMEOUT", async () => {
    const root = await tempRoot();
    const queue = createArtCraftQueue({ rootDir: root });
    const job = await queue.enqueueAndRun({
      job: makeJob("timeout-1"), binaryPath: process.execPath, argv: ["-e", "setInterval(()=>{},1000)"],
      allowUnguardedMemory: true, forceHardLimitAvailable: false, timeoutMs: 200,
    });
    expect(job.status).toBe("failed");
    expect(job.errorCode).toBe("TIMEOUT");
    expect(job.memory?.reapedCleanly).toBe(true);
    expect(typeof job.pid).toBe("number");
    if (job.pid) await waitDead(job.pid);
    expect(job.memory?.durationMs).toBeGreaterThanOrEqual(150);
  });

  it("passes zero secrets in the minimal subprocess env", async () => {
    const saved = { OS_SESSION_SECRET: process.env.OS_SESSION_SECRET, ANTHROPIC_API_KEY: process.env.ANTHROPIC_API_KEY, CUSTOM_TOKEN: process.env.CUSTOM_TOKEN };
    process.env.OS_SESSION_SECRET = "secret-1"; process.env.ANTHROPIC_API_KEY = "secret-2"; process.env.CUSTOM_TOKEN = "secret-3";
    try {
      const env = minimalArtCraftEnv("/tmp/staging");
      expect(Object.keys(env).sort()).toEqual(["HOME", "LANG", "NO_COLOR", "PATH", "TMPDIR"]);
      expect(JSON.stringify(env)).not.toMatch(/secret-|TOKEN|SECRET|API_KEY|PASSWORD/);
      const root = await tempRoot();
      const queue = createArtCraftQueue({ rootDir: root });
      const marker = path.join(root, "env.json");
      const job = await queue.enqueueAndRun({
        job: makeJob("env-1"), binaryPath: process.execPath,
        argv: ["-e", `require("node:fs").writeFileSync(process.argv[1], JSON.stringify(process.env))`, marker],
        allowUnguardedMemory: true, forceHardLimitAvailable: false,
      });
      expect(job.status).toBe("completed");
      const childEnv = JSON.parse(await fs.readFile(marker, "utf8")) as Record<string, string>;
      expect(Object.keys(childEnv).sort()).toEqual(["HOME", "LANG", "NO_COLOR", "PATH", "TMPDIR"]);
      expect(JSON.stringify(childEnv)).not.toMatch(/secret-|OS_SESSION_SECRET|ANTHROPIC_API_KEY|CUSTOM_TOKEN/);
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key]; else process.env[key] = value;
      }
    }
  });

  it("recovers crashed jobs and cleans a stale lock", async () => {
    const root = await tempRoot();
    const dirs = await ensureArtCraftDirs(root);
    const deadPid = spawnSync(process.execPath, ["-e", ""]).pid ?? 999_999;
    const jobs = {
      "crashed-1": makeJob("crashed-1", { status: "running", pid: deadPid, startedAt: new Date().toISOString() }),
      "queued-1": makeJob("queued-1", { status: "queued" }),
      "done-1": makeJob("done-1", { status: "completed" }),
    };
    await fs.writeFile(dirs.jobsStateFile, JSON.stringify({ schemaVersion: 1, updatedAt: new Date().toISOString(), jobs }));
    await fs.writeFile(dirs.lockFile, JSON.stringify({ pid: deadPid, jobId: "crashed-1", acquiredAt: new Date().toISOString() }));
    const queue = createArtCraftQueue({ rootDir: root });
    expect(await queue.recoverCrashedJobs()).toBe(2);
    const crashed = await queue.getJob("crashed-1");
    const queued = await queue.getJob("queued-1");
    expect(crashed?.status).toBe("failed");
    expect(crashed?.errorCode).toBe("CRASH_RECOVERED");
    expect(queued?.status).toBe("failed");
    expect(queued?.errorCode).toBe("CRASH_RECOVERED");
    expect((await queue.getJob("done-1"))?.status).toBe("completed");
    await expect(fs.stat(dirs.lockFile)).rejects.toThrow();
  });
});
