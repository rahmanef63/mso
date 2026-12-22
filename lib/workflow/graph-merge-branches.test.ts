import { afterAll, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dir = await mkdtemp(path.join(os.tmpdir(), "mso-graph-merge-"));
process.env.OS_AGENT_SESSIONS_DIR = dir; process.env.OS_MCP_MAX_SCOPE = "exec";
const { createWorkflowGraph } = await import("./graph-store");
const { startWorkflowGraph, workflowGraphRunStatus } = await import("./graph-engine");
const principal = "merge-owner", context = { principal, actor: principal, sessionId: "session", scope: "exec" as const };
afterAll(async () => { delete process.env.OS_AGENT_SESSIONS_DIR; await rm(dir, { recursive: true, force: true }); });

const node = (id: string, type: string, config: Record<string, unknown> = {}) => ({ id, name: id, type, position: { x: 0, y: 0 }, config });
async function merged(mode: string) {
  const graph = await createWorkflowGraph(principal, { name: `Merge ${mode}`, description: "", status: "draft", inputs: {}, metadata: {}, nodes: [
    node("start", "manual"), node("check", "condition", { path: "input.ok" }),
    node("yes", "output", { value: "yes" }), node("no", "output", { value: "no" }), node("merge", "merge", { mode }),
  ], edges: [
    { id: "e1", source: "start", target: "check" },
    { id: "e2", source: "check", target: "yes", sourceHandle: "true" }, { id: "e3", source: "check", target: "no", sourceHandle: "false" },
    { id: "e4", source: "yes", target: "merge" }, { id: "e5", source: "no", target: "merge" },
    { id: "e6", source: "check", target: "merge", sourceHandle: "false" },
  ] });
  const started = await startWorkflowGraph(graph, { ok: true }, `merge-${mode}`, context, () => undefined);
  const done = await workflowGraphRunStatus(principal, started.id, 5000);
  expect(done.state).toBe("completed");
  return done.nodes.find((row) => row.id === "merge")?.output;
}

it("merges only the branches this run selected", async () => {
  expect(await merged("passThrough")).toEqual({ text: "yes" });
  expect(await merged("append")).toEqual(["yes"]);
  expect(await merged("combine")).toEqual({ yes: "yes" });
});
