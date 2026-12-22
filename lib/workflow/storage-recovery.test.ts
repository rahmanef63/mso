import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { startWorkflow } from "./lifecycle";
import { loadWorkflowStore, persistWorkflowStore, resetWorkflowStoreCache } from "./storage";

let root = "", file = "";
beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-workflow-recovery-")); file = path.join(root, "memory.json");
  vi.stubEnv("OS_SKILL_MEMORY_STORE", file); resetWorkflowStoreCache();
});
afterEach(async () => { vi.restoreAllMocks(); resetWorkflowStoreCache(); vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

it("keeps learned memory usable when only the lease checkpoint is truncated, and keeps the evidence", async () => {
  await persistWorkflowStore(await loadWorkflowStore());
  await fs.writeFile(`${file}.active.json`, "", { mode: 0o600 });
  resetWorkflowStoreCache();
  expect((await loadWorkflowStore()).active).toEqual({});
  expect((await fs.readdir(root)).some((name) => name.startsWith("memory.json.active.json.corrupt-"))).toBe(true);
});

it("still refuses a corrupt recipe store instead of replacing it", async () => {
  await fs.writeFile(file, "{", { mode: 0o600 });
  await expect(loadWorkflowStore()).rejects.toThrow();
  expect(await fs.readFile(file, "utf8")).toBe("{");
});

it("rewrites the full snapshot after a failed full write so nothing is lost at restart", async () => {
  const store = await loadWorkflowStore();
  await persistWorkflowStore(store);
  const rename = vi.spyOn(fs, "rename").mockRejectedValueOnce(Object.assign(new Error("disk full"), { code: "ENOSPC" }));
  await expect(persistWorkflowStore(store)).rejects.toThrow("disk full");
  rename.mockRestore();
  const { workflow } = await startWorkflow({ actor: "agent", intent: "keep this lease" });
  resetWorkflowStoreCache();
  expect((await loadWorkflowStore()).active.agent?.[workflow.id]?.intent).toBe("keep this lease");
});
