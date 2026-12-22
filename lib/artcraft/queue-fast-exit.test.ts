import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as paths from "./paths";
import { createArtCraftQueue } from "./queue";
import type { ArtCraftJobRecord } from "./types";

const roots: string[] = [];
afterEach(async () => {
  vi.restoreAllMocks();
  await Promise.all(roots.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
});

async function run(binaryPath: string, argv: string[]) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "artcraft-fast-"));
  roots.push(root);
  // A busy disk: the worker is long gone before its "running" state is stored.
  const write = paths.atomicWriteJson;
  vi.spyOn(paths, "atomicWriteJson").mockImplementation(async (...args) => {
    await new Promise((resolve) => { setTimeout(resolve, 400); });
    return write(...args);
  });
  const job = { id: "fast-1", tenantId: "t", projectId: "p", status: "queued", createdAt: new Date().toISOString() } as unknown as ArtCraftJobRecord;
  return createArtCraftQueue({ rootDir: root }).enqueueAndRun({ job, binaryPath, argv, allowUnguardedMemory: true, forceHardLimitAvailable: false });
}

describe("queue with a worker that ends before its state is stored", () => {
  it("completes instead of waiting for an exit that already happened", async () => {
    const job = await run("/bin/sh", ["-c", "echo done"]);
    expect(job.status).toBe("completed");
    expect(job.result?.stdoutTail).toBe("done\n");
  }, 10_000);

  it("reports a missing binary instead of raising an uncaught error", async () => {
    expect(await run("/nonexistent/artcraft", [])).toMatchObject({ status: "failed", errorCode: "SPAWN_FAILED" });
  }, 10_000);
});
