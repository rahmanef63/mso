import { spawn } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { atomicWriteJson, ensureArtCraftDirs } from "./paths";
import { createArtCraftQueue } from "./queue";
import type { ArtCraftJobRecord } from "./types";

const exited = (child: ReturnType<typeof spawn>) => child.exitCode !== null || child.signalCode !== null;

/** A record left `running` by a server that died, whose pid is held by `child`. */
async function orphaned(cwd: (staging: string) => string) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "artcraft-pid-"));
  const dirs = await ensureArtCraftDirs(root);
  const staging = path.join(dirs.staging, "ac_1");
  await fs.mkdir(staging, { recursive: true });
  const child = spawn("sleep", ["30"], { detached: true, stdio: "ignore", cwd: cwd(staging) });
  const job = {
    id: "ac_1", status: "running", engine: "artcraft", appId: "t", toolVersion: "0", action: "inspect", tenantId: "t",
    projectId: "p", actor: "t", progress: 1, progressMessage: "", reason: "", createdAt: "", pid: child.pid,
  } satisfies ArtCraftJobRecord;
  await atomicWriteJson(dirs.jobsStateFile, { schemaVersion: 1, updatedAt: "", jobs: { ac_1: job } });
  return { root, child, queue: createArtCraftQueue({ rootDir: root }) };
}

it("does not kill an unrelated process that inherited a crashed job's pid", async () => {
  const { root, child, queue } = await orphaned(() => os.tmpdir());
  try {
    expect((await queue.cancelJob("ac_1")).job?.status).toBe("cancelled");
    expect(exited(child)).toBe(false);
  } finally {
    child.kill("SIGKILL");
    await fs.rm(root, { recursive: true, force: true });
  }
});

it("still kills a worker that outlived its server", async () => {
  const { root, child, queue } = await orphaned((staging) => staging);
  const gone = new Promise((resolve) => child.once("exit", resolve));
  try {
    await queue.cancelJob("ac_1");
    await gone;
    expect(exited(child)).toBe(true);
  } finally {
    child.kill("SIGKILL");
    await fs.rm(root, { recursive: true, force: true });
  }
});
