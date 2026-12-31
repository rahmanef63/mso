import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { WorkflowGraphRun } from "@/lib/contracts/workflow-graph";
import * as privateFile from "./private-file";
import { createWorkflowGraphRun, pruneWorkflowGraphRuns, readWorkflowGraphRun, writeWorkflowGraphRun } from "./graph-run-store";

const owner = "a".repeat(64), id = "b".repeat(32);
let dir = "";
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "mso-run-retention-")); vi.stubEnv("OS_AGENT_SESSIONS_DIR", dir); });
afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

it("does not fail a new run because a concurrent start pruned the same receipt or one file is unsafe", async () => {
  const folder = path.join(dir, ".workflow-graph-runs", owner);
  await mkdir(folder, { recursive: true, mode: 0o700 });
  await writeFile(path.join(folder, `${"c".repeat(32)}.json`), "{}", { mode: 0o644 });
  const list = privateFile.listWorkflowFiles;
  vi.spyOn(privateFile, "listWorkflowFiles").mockImplementation(async (target) => [...await list(target), `${"d".repeat(32)}.json`]);
  await expect(pruneWorkflowGraphRuns(owner)).resolves.toBeUndefined();
});

it("keeps a wide run's receipt writable and preserves its explicit output", async () => {
  const at = new Date().toISOString(), big = "x".repeat(12 * 1024);
  const run = { version: 1, id, owner, sessionId: "s", graphId: "g", graphRevision: "r", graphName: "Wide", idempotencyKey: "k", fingerprint: "f", state: "completed", startedAt: at, updatedAt: at, pid: 1, instance: "i",
    nodes: [...Array.from({ length: 150 }, (_, n) => ({ id: `n${n}`, name: "Tool", type: "tool", state: "completed", logs: [], output: { text: big } })),
      { id: "out", name: "Out", type: "output", state: "completed", logs: [], output: { text: "final" } }] } as unknown as WorkflowGraphRun;
  await writeWorkflowGraphRun(run);
  const saved = await readWorkflowGraphRun(owner, id);
  expect(saved?.state).toBe("completed");
  expect(saved?.nodes.at(-1)?.output).toEqual({ text: "final" });
  expect(saved?.nodes.some((row) => (row.output as { truncated?: boolean }).truncated)).toBe(true);
});

it.each([false, true])("never prunes running records, all active=%s", async full => {
  const names = Array.from({ length: 1_000 }, (_, i) => `${String(i).padStart(32, "0")}.json`);
  vi.spyOn(privateFile, "listWorkflowFiles").mockResolvedValue(names);
  vi.spyOn(privateFile, "workflowFileMtime").mockImplementation(async p => Number(path.basename(p, ".json")));
  vi.spyOn(privateFile, "readWorkflowJson").mockImplementation(async p => ({
    version: 1, owner, id: path.basename(p, ".json"), nodes: [],
    state: full || p.endsWith(names[0]) ? "running" : "completed",
  }));
  const remove = vi.spyOn(privateFile, "removeWorkflowFile").mockResolvedValue(undefined);
  await pruneWorkflowGraphRuns(owner);
  if (full) {
    const write = vi.spyOn(privateFile, "writeWorkflowFile");
    await expect(createWorkflowGraphRun({ id, owner, state:"running" } as WorkflowGraphRun))
      .rejects.toThrow("workflow receipt capacity exhausted");
    expect(write).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  }
  else expect(remove).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(names[1]));
});
