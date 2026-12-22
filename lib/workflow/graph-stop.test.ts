import { afterAll, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { CapabilityTool } from "@/lib/capabilities/tool";

vi.mock("@/lib/capabilities/execute", () => ({ executeCapabilityCall: async ({ tool, args, context }: { tool: CapabilityTool; args: Record<string, unknown>; context: never }) => {
  try { return { kind: "success", result: await tool.run(args, context) }; }
  catch (error) { return { kind: "error", message: error instanceof Error ? error.message : String(error) }; }
} }));
const dir = await mkdtemp(path.join(os.tmpdir(), "mso-graph-stop-"));
process.env.OS_AGENT_SESSIONS_DIR = dir; process.env.OS_MCP_MAX_SCOPE = "exec";
const { createWorkflowGraph, workflowGraphOwner } = await import("./graph-store");
const { listWorkflowGraphRuns } = await import("./graph-run-store");
const { requestWorkflowGraphStop, startWorkflowGraph, workflowGraphRunStatus } = await import("./graph-engine");
const principal = "stop-owner", context = { principal, actor: principal, sessionId: "session", scope: "exec" as const };
const action = vi.fn();
const tool: CapabilityTool = { name: "fixture_action", description: "fixture", scope: "exec", inputSchema: { type: "object", properties: {} }, run: action };
const resolve = (name: string) => name === tool.name ? tool : undefined;
afterAll(async () => { delete process.env.OS_AGENT_SESSIONS_DIR; await rm(dir, { recursive: true, force: true }); });
beforeEach(() => { action.mockReset(); });

const graph = (name: string, type: string, config: Record<string, unknown>) => createWorkflowGraph(principal, {
  name, description: "", status: "draft", inputs: {}, metadata: {}, nodes: [
    { id: "start", name: "Start", type: "manual", position: { x: 0, y: 0 }, config: {} },
    { id: "work", name: "Work", type, position: { x: 100, y: 0 }, config },
  ], edges: [{ id: "e1", source: "start", target: "work" }] });

it.each([
  ["retries", "tool", { tool: tool.name, retry: { maxAttempts: 5, backoffMs: 0 } }, true],
  ["loop items", "loop", { tool: tool.name, items: [1, 2, 3, 4, 5] }, false],
] as const)("issues no further %s after a stop request", async (name, type, config, failure) => {
  const definition = await graph(name, type, config);
  let id = "";
  action.mockImplementation(async () => {
    await vi.waitFor(() => expect(id).toBeTruthy());
    await requestWorkflowGraphStop(principal, id);
    if (failure) throw new Error("failed");
    return { ok: true };
  });
  id = (await startWorkflowGraph(definition, {}, `stop-${type}`, context, resolve)).id;
  expect((await workflowGraphRunStatus(principal, id, 5000)).state).toBe("interrupted");
  expect(action).toHaveBeenCalledTimes(1);
});

it("stops a waiting child run together with its parent instead of sleeping on", async () => {
  const child = await graph("Child", "wait", { delayMs: 60_000 });
  const parent = await graph("Parent", "subflow", { workflowId: child.id });
  const started = await startWorkflowGraph(parent, {}, "stop-parent", context, resolve);
  const childRun = async () => (await listWorkflowGraphRuns(workflowGraphOwner(principal), { graphId: child.id })).runs[0];
  await vi.waitFor(async () => expect(await childRun()).toBeTruthy());
  await requestWorkflowGraphStop(principal, started.id);
  expect((await workflowGraphRunStatus(principal, started.id, 5000)).state).toBe("interrupted");
  expect((await childRun())?.state).toBe("interrupted");
}, 10_000);
