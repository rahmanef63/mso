import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { FlowRun } from "@/lib/contracts/automation";
import type { WorkflowGraphRun } from "@/lib/contracts/workflow-graph";
import { workflowGraphRunStatus } from "./graph-engine";
import { workflowGraphOwner } from "./graph-store";
import { writeWorkflowGraphRun } from "./graph-run-store";
import { flowOwner, pruneFlowReceipts, writeFlowRun } from "./automation-store";

const principal = "liveness-owner", state = globalThis as typeof globalThis & { msoGraphInstance?: string };
let dir = "";
beforeEach(async () => { dir = await mkdtemp(path.join(os.tmpdir(), "mso-liveness-")); vi.stubEnv("OS_AGENT_SESSIONS_DIR", dir); vi.stubEnv("OS_MCP_MAX_SCOPE", "exec"); });
afterEach(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

const beforeBoot = new Date(Date.now() - os.uptime() * 1000 - 3_600_000).toISOString(), now = () => new Date().toISOString();
const status = async (pid: number, instance: string, startedAt: string) => {
  const id = "e".repeat(32);
  await writeWorkflowGraphRun({ version: 1, id, owner: workflowGraphOwner(principal), sessionId: "s", graphId: "g", graphRevision: "r", graphName: "G", idempotencyKey: "k", fingerprint: "f",
    state: "running", startedAt, updatedAt: startedAt, pid, instance, nodes: [] } as unknown as WorkflowGraphRun);
  return (await workflowGraphRunStatus(principal, id)).state;
};

it("recovers a dead run whose process id is reused after a container restart or a reboot", async () => {
  expect(await status(process.pid, "previous-container", now())).toBe("interrupted");
  expect(await status(process.ppid, "before-reboot", beforeBoot)).toBe("interrupted");
  expect(await status(process.ppid, "live-sibling", now())).toBe("running");
});

it("recovers a run of this runtime whose final receipt write failed", async () => {
  expect(await status(process.pid, state.msoGraphInstance!, now())).toBe("interrupted");
});

it("does not let dead flows exhaust the running quota after a restart with the same process id", async () => {
  const owner = flowOwner(principal);
  for (let n = 0; n < 4; n += 1) await writeFlowRun({ version: 1, id: String(n).repeat(32), owner, sessionId: "s", project: "p", flow: "f", fingerprint: "f",
    pid: process.pid, instance: "previous-container", state: "running", startedAt: now(), updatedAt: now(), steps: [] } as FlowRun);
  await expect(pruneFlowReceipts(owner, "current")).resolves.toBeUndefined();
});
