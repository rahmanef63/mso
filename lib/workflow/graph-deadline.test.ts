import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createWorkflowGraph } from "./graph-store";
import { startWorkflowGraph, workflowGraphRunStatus } from "./graph-engine";
import * as runtime from "./graph-runtime";

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "mso-deadline-"));
  vi.stubEnv("OS_AGENT_SESSIONS_DIR", dir);
  vi.stubEnv("OS_MCP_MAX_SCOPE", "exec");
});
afterEach(async () => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  await rm(dir, { recursive: true, force: true });
});

it.each([false, true])("stops new dispatch at 901 seconds, retry=%s", async retry => {
  const principal = "deadline-fixture";
  const graph = await createWorkflowGraph(principal, {
    name: "Budget", description: "", status: "draft", inputs: {}, metadata: {},
    nodes: ["a", "b", "c"].map((id, i) => ({
      id, name: id, type: i ? "tool" : "manual", position: { x: i * 100, y: 0 },
      config: i ? { tool: "fixture_action", retry: { maxAttempts: 3, backoffMs: 0 } } : {},
    })),
    edges: [{ id: "ab", source: "a", target: "b" }, { id: "bc", source: "b", target: "c" }],
  });
  const calls: string[] = [];
  vi.spyOn(runtime, "executeNode").mockImplementation(async (node, run) => {
    calls.push(node.id);
    if (node.id === "b") {
      vi.spyOn(Date, "now").mockReturnValue(Date.parse(run.startedAt) + 901_000);
      if (retry) throw new Error("retry fixture");
    }
    return { output: {} };
  });
  const context = { principal, actor: principal, sessionId: "fixture", scope: "exec" as const };
  const run = await startWorkflowGraph(graph, {}, "budget", context, () => undefined);
  const done = await workflowGraphRunStatus(principal, run.id, 5000);
  expect(done.state).toBe("failed");
  expect(done.error).toContain("15 minutes");
  expect(calls).toEqual(["a", "b"]);
  expect(done.nodes[1].attempts).toBe(1);
  expect(done.nodes[2].state).toBe("blocked");
});
