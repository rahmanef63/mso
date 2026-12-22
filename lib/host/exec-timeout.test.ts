import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { promises as fs, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { runCommand } from "./exec";

let dir: string;

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "mso-exec-timeout-"));
  vi.stubEnv("OS_FS_WRITE_ROOTS", dir);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await fs.rm(dir, { recursive: true, force: true });
});

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    // A killed orphan stays a zombie until PID 1 reaps it; it still answers signal 0.
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch (err) {
    return !["ESRCH", "ENOENT"].includes((err as NodeJS.ErrnoException).code ?? "");
  }
}

async function waitForDead(pid: number, deadlineMs = 1_500): Promise<boolean> {
  const start = Date.now();
  while (Date.now() - start < deadlineMs) {
    if (!isAlive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  return !isAlive(pid);
}

describe("exec process-group termination", () => {
  it("kills the entire detached process group on timeout, leaving no orphan child processes", async () => {
    const pidFile = path.join(dir, "child.pid");
    // Child traps SIGTERM to prove SIGKILL cleans up stubborn descendants too.
    const cmd = `(trap '' TERM; sleep 30) & echo $! > ${JSON.stringify(pidFile)}; wait`;
    const result = await runCommand(cmd, dir, {}, { timeoutMs: 250 });

    expect(result.code).not.toBe(0);
    expect(result.stderr).toContain("[timed out after");
    const childPid = Number((await fs.readFile(pidFile, "utf8")).trim());
    expect(Number.isInteger(childPid) && childPid > 0).toBe(true);
    expect(await waitForDead(childPid)).toBe(true);
  });

  it("kills the entire detached process group when aborted via AbortSignal", async () => {
    const pidFile = path.join(dir, "abort.pid");
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 200);
    try {
      const cmd = `sleep 30 & echo $! > ${JSON.stringify(pidFile)}; wait`;
      const result = await runCommand(cmd, dir, {}, { timeoutMs: 10_000, signal: controller.signal });
      expect(result.code).not.toBe(0);
      expect(result.stderr).toContain("[aborted]");
      const childPid = Number((await fs.readFile(pidFile, "utf8")).trim());
      expect(Number.isInteger(childPid) && childPid > 0).toBe(true);
      expect(await waitForDead(childPid)).toBe(true);
    } finally {
      clearTimeout(timer);
    }
  });
});
