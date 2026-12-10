import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { MsoRequest } from "@/lib/http/mso-fetch";
import type { CapabilityTool } from "@/lib/capabilities/tool";
import type { WorkflowGraphNode } from "@/lib/contracts/workflow-graph";

const dir = await mkdtemp(path.join(os.tmpdir(), "mso-task-workspace-"));
process.env.OS_AGENT_SESSIONS_DIR = path.join(dir, "sessions");
process.env.OS_ORGANIZATION_STORE = path.join(dir, "organization.json");
process.env.OS_DEVICE_STORE = path.join(dir, "devices.json");
process.env.OS_MCP_MAX_SCOPE = "exec";

const { approveDevice } = await import("@/lib/auth/device-store");
const { createAgentSession } = await import("@/lib/agent/session-store");
const { getOrganizationChart, upsertOrganizationSeat, upsertOrganizationUnit } = await import("@/lib/agent/organization-store");
const { listOwnerResources, readOwnerResource } = await import("@/lib/agent/resource-explorer");
const { createWorkflowGraph, setWorkflowScheduleDisabled, workflowGraphOwner } = await import("./graph-store");
const { startWorkflowGraph, workflowGraphRunStatus } = await import("./graph-engine");
const { listWorkflowGraphRuns } = await import("./graph-run-store");
const { tickWorkflowScheduler } = await import("./graph-triggers");
const { setWorkflowVariable } = await import("./variables");
const deviceId = "190fee997c102f582301ce2fcb727402";
const principal = `web:${deviceId}`;

const node = (id: string, type: WorkflowGraphNode["type"], config: Record<string, unknown> = {}) =>
  ({ id, name: id, type, config, position: { x: 0, y: 0 } });
const chain = (...nodes: WorkflowGraphNode[]) => nodes.slice(1).map((item, i) => ({ id: `e-${i}`, source: nodes[i].id, target: item.id }));
const definitions = (name: string, nodes: WorkflowGraphNode[], edges = chain(...nodes)) => ({ name, nodes, edges, description: "", inputs: {}, status: "active", metadata: {} });

function tool(name: string, scope: CapabilityTool["scope"], run: CapabilityTool["run"]): CapabilityTool {
  return { name, scope, description: "Synthetic transport fixture", inputSchema: { type: "object", properties: {} }, run };
}
const toolResolver = (...tools: CapabilityTool[]) => (name: string) => tools.find(row => row.name === name);
const task = (id: string, state: string, text = "synthetic result") => ({
  id, status: { state: "TASK_STATE_" + state },
  artifacts: [{ name: "Report", parts: [{ text }] }],
  history: [{ role: "ROLE_USER", parts: [{ text: "unshared prior objective" }] }],
});

async function configure() {
  await approveDevice(deviceId, "Task workspace fixture", "owner");
  let chart = await getOrganizationChart();
  chart = await upsertOrganizationUnit(chart.revision, { id: "unit_task", key: "task", name: "Task team", kind: "division" });
  for (const [id, target] of [["research", { kind: "a2a", ref: "research" }], ["review", { kind: "local-agent", ref: "review" }]] as const) {
    chart = await upsertOrganizationSeat(chart.revision, { id, unitId: "unit_task", name: id, title: id, role: id, state: "active", seatMode: "on_demand", target }, "exec");
  }
}

beforeAll(configure);

afterAll(async () => {
  for (const key of ["OS_AGENT_SESSIONS_DIR", "OS_ORGANIZATION_STORE", "OS_DEVICE_STORE", "OS_MCP_MAX_SCOPE"]) delete process.env[key];
  await rm(dir, { recursive: true, force: true });
});

describe("MSO task workspace", () => {
  it("chains remote and local agents only after a matching terminal reply and saves the final result", async () => {
    const session = await createAgentSession(principal, "cli", { title: "Task manager fixture" });
    const graph = await createWorkflowGraph(principal, definitions("Agent sequence", [
      node("start", "manual"),
      node("research", "agent", { orgSeatId: "research", message: "Collect findings", requireCompletion: true, retry: { maxAttempts: 3 } }),
      node("review", "agent", { orgSeatId: "review", message: "Review findings", requireCompletion: true, handoffContext: { $ref: "nodes.research.output.result" } }),
      node("report", "output", { saveReport: true, value: { $ref: "nodes.review.output.result" } }),
    ]));
    const first = vi.fn().mockResolvedValue({ response: { task: task("remote-task", "WORKING") } });
    const check = vi.fn().mockImplementation(() => {
      expect(local).not.toHaveBeenCalled();
      return task("remote-task", "COMPLETED", "findings passed to review");
    });
    const local = vi.fn().mockResolvedValue({ session: { title: "Unshared session" }, task: task("local-task", "COMPLETED", "review ready") });
    const resolve = toolResolver(tool("a2a_handoff", "exec", first), tool("a2a_task_get", "read", check), tool("local_agent_request", "exec", local));
    const context = { principal, actor: principal, sessionId: session.id, scope: "exec" as const };
    const run = await startWorkflowGraph(graph, {}, "agent-sequence", context, resolve);
    const done = await workflowGraphRunStatus(principal, run.id, 10_000);
    expect(done.state).toBe("completed");
    expect(first).toHaveBeenCalledTimes(1);
    expect(check).toHaveBeenCalledWith(expect.objectContaining({ task_id: "remote-task" }), expect.anything());
    expect(local).toHaveBeenCalledWith(expect.objectContaining({ objective: expect.stringContaining("findings passed to review") }), expect.anything());
    expect(JSON.stringify(local.mock.calls[0][0])).not.toContain("unshared prior objective");
    const items = await listOwnerResources(new URLSearchParams("q=agent-sequence"));
    expect(items.resources).toHaveLength(1);
    const artifact = await readOwnerResource(session.id, items.resources[0].id);
    expect(artifact?.bytes.toString()).toContain("review ready");
    expect(artifact?.bytes.toString()).not.toContain("Unshared session");

    first.mockResolvedValue({ response: { task: task("remote-blocked", "INPUT_REQUIRED") } });
    const blocked = await startWorkflowGraph(graph, {}, "blocked-sequence", context, resolve);
    const failed = await workflowGraphRunStatus(principal, blocked.id, 5000);
    expect(failed.state).toBe("failed");
    expect(failed.nodes.find(row => row.id === "review")?.state).toBe("blocked");
    expect(first).toHaveBeenCalledTimes(2);
    expect(local).toHaveBeenCalledTimes(1);
  }, 20_000);

  it("pauses and resumes one schedule with revision checks, then starts only the selected workflow entry", async () => {
    const start = node("start", "manual");
    const integrated = node("integration", "integration", { user: "reviewed-user", provider: "fixture", connection: "existing", operation: "inspect" });
    const hook = node("incoming", "webhook", { secretRef: "INBOUND", path: "/schedule-fixture" });
    const other = node("other", "tool", { tool: "other_branch" });
    const child = await createWorkflowGraph(principal, definitions("Fixture provider", [start, integrated, hook, other], [...chain(start, integrated), {
      id: "hook-edge", source: hook.id, target: other.id,
    }]));
    const when = node("when", "schedule", { mode: "runAt", runAt: "2026-12-07T08:00:00+07:00", missedPolicy: "run_once" });
    const parent = await createWorkflowGraph(principal, definitions("Fixture scheduler", [when, node("then", "subflow", {
      workflowId: child.id, manualEntry: true,
    })]));
    const integration = vi.fn().mockResolvedValue({ report: "fixture-ok" });
    const unrelated = vi.fn().mockResolvedValue({ ok: true });
    const resolve = toolResolver(tool("integration_execute", "exec", integration), tool("other_branch", "read", unrelated));
    const at = new Date("2026-12-07T01:01:00Z");
    const paused = await setWorkflowScheduleDisabled(principal, parent.id, parent.revision, "when", true);
    await expect(setWorkflowScheduleDisabled(principal, parent.id, parent.revision, "when", false)).rejects.toThrow(/revision changed/);
    await tickWorkflowScheduler(resolve, at);
    expect((await listWorkflowGraphRuns(workflowGraphOwner(principal), { graphId: parent.id })).total).toBe(0);
    const resumed = await setWorkflowScheduleDisabled(principal, parent.id, paused.revision, "when", false);
    expect(resumed.nodes[1]).toEqual(parent.nodes[1]);
    await tickWorkflowScheduler(resolve, at);
    const history = await listWorkflowGraphRuns(workflowGraphOwner(principal), { graphId: parent.id });
    expect(history.total).toBe(1);
    expect((await workflowGraphRunStatus(principal, history.runs[0].id, 5000)).state).toBe("completed");
    await tickWorkflowScheduler(resolve, new Date("2026-12-08T01:01:00Z"));
    expect(integration).toHaveBeenCalledTimes(1);
    expect(integration).toHaveBeenCalledWith(expect.objectContaining({ user: "reviewed-user", provider: "fixture", connection: "existing", operation: "inspect" }), expect.anything());
    expect(unrelated).not.toHaveBeenCalled();
  });

  it("edits only the saved cadence and keeps the action graph and revision checks intact", async () => {
    const { setWorkflowScheduleConfig } = await import("./schedule-store");
    const when = node("when", "schedule", { mode: "cron", cron: "0 8 * * *", timezone: "Asia/Jakarta", dayMatch: "or" });
    const then = node("then", "subflow", { workflowId: "fixture-child", manualEntry: true, input: { $ref: "input" } });
    const graph = await createWorkflowGraph(principal, definitions("Cadence fixture", [when, then]));
    await expect(setWorkflowScheduleConfig(principal, graph.id, graph.revision, "when", { mode: "cron", cron: "0 0 9 * * *" }))
      .rejects.toThrow(/cron/);
    const edited = await setWorkflowScheduleConfig(principal, graph.id, graph.revision, "when",
      { mode: "interval", everyMinutes: 45 });
    expect(edited.revision).not.toBe(graph.revision);
    expect(edited.nodes[0].config).toEqual({ mode: "interval", everyMinutes: 45 });
    // Action nodes, edges and positions are untouched by a cadence edit.
    expect(edited.nodes[1]).toEqual(graph.nodes[1]);
    expect(edited.edges).toEqual(graph.edges);
    await expect(setWorkflowScheduleConfig(principal, graph.id, graph.revision, "when", { mode: "interval", everyMinutes: 30 }))
      .rejects.toThrow(/revision changed/);
    await expect(setWorkflowScheduleConfig(principal, graph.id, edited.revision, "then", { mode: "interval", everyMinutes: 30 }))
      .rejects.toThrow(/schedule node not found/);
  });

  it("turns an authenticated webhook report into a single Explorer artifact", async () => {
    const { handleWorkflowWebhook } = await import("@/app/api/v1/workflows/webhook/[...hook]/route-handler");
    const key = "INBOUND_REPORT";
    const secret = "synthetic-webhook-secret";
    await setWorkflowVariable(principal, key, secret, true);
    const graph = await createWorkflowGraph(principal, definitions("External update", [
      node("incoming", "webhook", { authVariable: key, responseMode: "lastNode" }),
      node("report", "output", { saveReport: true, reportFrom: "input.body" }),
    ]));
    const endpoint = `https://fixture.example/api/v1/workflows/webhook/${graph.id}/incoming`;
    const params = { params: Promise.resolve({ hook: [graph.id, "incoming"] }) };
    const report = { summary: "External AI produced a report", link: "https://example.test/report" };
    const request = (bearer: string) => new MsoRequest(endpoint, { method: "POST", body: JSON.stringify(report), headers: {
      "content-type": "application/json", "idempotency-key": "fixture-delivery", authorization: "Bearer " + bearer,
    } });
    expect((await handleWorkflowWebhook(request("incorrect"), params)).status).toBe(401);
    const accepted = await handleWorkflowWebhook(request(secret), params);
    expect(accepted.status).toBe(200);
    const retried = await handleWorkflowWebhook(request(secret), params);
    expect(retried.status).toBe(200);
    const listing = await listOwnerResources(new URLSearchParams("q=external-update"));
    expect(listing.resources).toHaveLength(1);
    const { sessionId, id } = listing.resources[0];
    const artifact = await readOwnerResource(sessionId, id);
    expect(JSON.parse(artifact!.bytes.toString())).toEqual({ result: report });
    expect(artifact!.bytes.toString()).not.toContain(secret);
  }, 20_000);
});
