import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cancelExecJob, getExecJob, startExecJob } from "./exec-jobs";

const ids: string[] = [];

afterEach(() => {
  for (const id of ids.splice(0)) {
    try {
      cancelExecJob(id, "mcp:test", "w1");
    } catch {
      // A refused/completed job can already be gone only after retention cleanup.
    }
  }
});

async function start(command: string, actor = "mcp:test") {
  const job = await startExecJob({ command, actor, workflowId: "w1" });
  ids.push(job.id);
  return job;
}

async function wait(id: string, actor = "mcp:test") {
  for (let index = 0; index < 100; index += 1) {
    const job = getExecJob(id, actor, "w1");
    if (job.state !== "running") return job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("job did not finish");
}

describe("bounded asynchronous exec jobs", () => {
  it("returns immediately and later exposes captured output", async () => {
    const job = await start("sleep 0.05; printf hello");
    expect(job.state).toBe("running");

    const done = await wait(job.id);
    expect(done).toMatchObject({
      state: "completed",
      code: 0,
      stdout: "hello",
      workflowId: "w1",
      outputTruncated: false,
    });
  });

  it("binds status and cancellation to the creating MCP actor", async () => {
    const job = await start("sleep 2");
    expect(() => getExecJob(job.id, "mcp:other", "w1")).toThrow("Unknown exec job");
    expect(() => getExecJob(job.id, "mcp:test", "w2")).toThrow("Unknown exec job");
    expect(cancelExecJob(job.id, "mcp:test", "w1").state).toBe("cancelled");
  });

  it("uses the same catastrophic-command refusal as exec_run", async () => {
    const dangerous = ["dd if=/dev/zero", "of=/dev/sda"].join(" ");
    const job = await start(dangerous);
    expect(job).toMatchObject({ state: "refused", code: 126 });
    expect(job.stderr).toContain("refused:");
  });

  it("reports non-zero exits without converting them to completed", async () => {
    const job = await start("printf problem >&2; exit 7");
    const done = await wait(job.id);
    expect(done).toMatchObject({ state: "failed", code: 7, stderr: "problem" });
  });

  it("holds the active-job cap when starts arrive together", async () => {
    const actor = "mcp:burst";
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, () => startExecJob({ command: "sleep 5", actor, workflowId: "w1" })),
    );
    const started = results.flatMap((r) => (r.status === "fulfilled" ? [r.value.id] : []));
    for (const id of started) cancelExecJob(id, actor, "w1");
    expect(started).toHaveLength(4);
  });

  it("does not keep a slot for a command the OS refuses to spawn", async () => {
    const actor = "mcp:spawn-fail";
    for (let i = 0; i < 4; i += 1) {
      await expect(startExecJob({ command: "echo \0", actor, workflowId: "w1" })).rejects.toThrow();
    }
    const job = await startExecJob({ command: "echo ok", actor, workflowId: "w1" });
    expect(await wait(job.id, actor)).toMatchObject({ state: "completed", stdout: "ok\n" });
  });

  it("keeps a bounded number of finished jobs, newest last", async () => {
    const actor = "mcp:history";
    const made: string[] = [];
    for (let i = 0; i < 34; i += 1) made.push((await startExecJob({ command: "mkfs /dev/null", actor, workflowId: "w1" })).id);
    expect(() => getExecJob(made[0], actor, "w1")).toThrow("Unknown exec job");
    expect(getExecJob(made[33], actor, "w1").state).toBe("refused");
  });

  it("gives a job end-of-input instead of letting it wait 20 minutes on stdin", async () => {
    expect(await wait((await start("cat; echo done")).id)).toMatchObject({ state: "completed", stdout: "done\n" });
  });

  it("does not corrupt a character split across two output chunks", async () => {
    const job = await start("printf '\\344\\270'; sleep 0.1; printf '\\200'");
    expect((await wait(job.id)).stdout).toBe("\u4e00");
  });

  it("kills a descendant that ignored SIGTERM and closed its output", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "mso-job-kill-"));
    try {
      const pidFile = path.join(dir, "pid");
      const job = await start(`(trap '' TERM; echo $BASHPID > ${pidFile}; while :; do sleep 0.2; done) >/dev/null 2>&1 & wait`);
      const seen = () => { try { return Number(readFileSync(pidFile, "utf8")); } catch { return 0; } };
      while (!seen()) await new Promise((r) => setTimeout(r, 10));
      const pid = seen();
      cancelExecJob(job.id, "mcp:test", "w1");
      // An unreaped zombie still answers signal 0, so ask /proc for the state.
      const alive = () => { try { return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
      for (let i = 0; i < 30 && alive(); i += 1) await new Promise((r) => setTimeout(r, 100));
      const survived = alive();
      if (survived) process.kill(pid, "SIGKILL");
      expect(survived).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
