import { afterAll, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const dir = await mkdtemp(path.join(os.tmpdir(), "mso-webhook-source-"));
vi.stubEnv("OS_AGENT_SESSIONS_DIR", dir);
const { createWorkflowGraph } = await import("./graph-store");
const { findActiveWebhookSource } = await import("./graph-triggers");
afterAll(async () => { vi.unstubAllEnvs(); await rm(dir, { recursive: true, force: true }); });

it("resolves the caller's own webhook when another device holds a graph with the same id", async () => {
  const graph = { id: "shared", name: "Hook", description: "", status: "active", inputs: {}, metadata: {}, edges: [],
    nodes: [{ id: "hook", name: "Hook", type: "webhook", position: { x: 0, y: 0 }, config: { authVariable: "TOKEN" } }] };
  const principals = ["web:aaaaaaaaaaaaaaaa", "web:bbbbbbbbbbbbbbbb"];
  for (const principal of principals) await createWorkflowGraph(principal, graph);
  for (const principal of principals) {
    expect((await findActiveWebhookSource("shared", "hook", async (source) => source.principal === principal))?.principal).toBe(principal);
  }
  expect(await findActiveWebhookSource("shared", "hook", async () => false)).not.toBeNull();
});
