// The owner surface and a real run through the graph engine; only the network call is replaced.
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

type Ssrf = typeof import("@/lib/host/ssrf");
const mocks = vi.hoisted(() => ({ role: "owner", fetch: vi.fn() }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => ({ role: mocks.role, session: { device_id: "fixture-device" } }) }));
vi.mock("@/lib/auth/device-store", () => ({ getApprovedDevice: async () => ({ role: mocks.role }) }));
vi.mock("@/lib/host/limits-api", async (original) => ({ ...await original<object>(), rateLimited: () => false }));
vi.mock("@/lib/host/ssrf", async (original) => ({ ...await original<Ssrf>(), safeProviderFetch: mocks.fetch }));
vi.mock("@/lib/mcp/capability-runtime", () => ({ msoCapabilityRuntime: { list: () => [] } }));
vi.mock("@/lib/mcp/tools", () => ({ TOOLS_BY_NAME: new Map() }));

const directory = await mkdtemp(path.join(os.tmpdir(), "mso-http-action-route-"));
process.env.OS_AGENT_SESSIONS_DIR = directory;
process.env.OS_AUDIT_LOG = path.join(directory, "audit.log");
const { GET, POST } = await import("./route");
const { createWorkflowGraph } = await import("@/lib/workflow/graph-store");
const { startWorkflowGraph, workflowGraphRunStatus } = await import("@/lib/workflow/graph-engine");
afterAll(() => rm(directory, { recursive: true, force: true }));

const SECRET = "fixture-secret-0001", principal = "web:fixture-device";
const definition = {
  id: "status_update", origin: "https://status.example.com", method: "POST", path: "/api/status",
  header: "OAI-Sites-Authorization", secret: "STATUS_TOKEN", fields: { state: { type: "string", required: true } },
};
const post = async (body: Record<string, unknown>) => {
  const response = await POST(new MsoRequest("http://localhost/api/v1/workflows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  return { status: response.status, body: await response.json() };
};
const run = async (key: string) => {
  const graph = await createWorkflowGraph(principal, { name: "Status", description: "", status: "draft", inputs: {}, metadata: {}, edges: [{ id: "a", source: "start", target: "send" }], nodes: [
    { id: "start", name: "Start", type: "manual", position: { x: 0, y: 0 }, config: {} },
    { id: "send", name: "Send", type: "http_action", position: { x: 1, y: 0 }, config: { action: "status_update", payload: { state: { $ref: "input.state" } }, retry: { maxAttempts: 5 } } },
  ] });
  const context = { principal, actor: principal, sessionId: "session", scope: "exec" as const };
  const started = await startWorkflowGraph(graph, { state: "up" }, key, context, () => undefined);
  return workflowGraphRunStatus(principal, started.id, 5000);
};
async function filesHolding(text: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile()).map((entry) => path.join(entry.parentPath, entry.name));
  const bodies = await Promise.all(files.map((file) => readFile(file, "utf8")));
  return files.filter((_file, index) => bodies[index]!.includes(text)).map((file) => path.basename(file));
}

beforeEach(async () => {
  mocks.role = "owner";
  process.env.OS_MCP_MAX_SCOPE = "exec";
  mocks.fetch.mockReset().mockImplementation(async () => new Response(`echo ${SECRET}`, { status: 200, headers: { "x-request-id": "req-42" } }));
  await post({ action: "variable_set", key: "STATUS_TOKEN", value: SECRET, secret: true });
  const saved = await post({ action: "http_action_save", definition });
  await post({ action: "http_action_authorize", id: "status_update", expected_revision: saved.body.revision });
});

describe("http action owner surface", () => {
  it.each(["operator", "viewer"])("refuses a %s", async (role) => {
    mocks.role = role;
    for (const action of ["http_action_save", "http_action_authorize", "http_action_revoke", "http_action_delete"]) {
      expect((await post({ action, id: "status_update", definition })).status).toBe(403);
    }
    expect((await GET(new MsoRequest("http://localhost/api/v1/workflows?http_actions=1"))).status).toBe(401);
  });

  it("lists the approval without the secret", async () => {
    const body = await (await GET(new MsoRequest("http://localhost/api/v1/workflows?http_actions=1"))).text();
    expect(JSON.parse(body).actions).toEqual([expect.objectContaining({ id: "status_update", authorized: true, secret: "STATUS_TOKEN" })]);
    expect(body).not.toContain(SECRET);
  });
});

describe("http action in a workflow run", () => {
  it("keeps the secret out of graphs, history and the audit log", async () => {
    const done = await run("success");
    expect(done.state).toBe("completed");
    expect(done.nodes.find((node) => node.id === "send")?.output).toMatchObject({ ok: true, status: 200, correlationId: "req-42" });
    expect(await filesHolding(SECRET)).toEqual(["variables.json"]);
    expect(await filesHolding("workflow.http_action")).toEqual(["audit.log"]);
  });

  it("fails once, without retrying a request that may have been applied", async () => {
    mocks.fetch.mockRejectedValue(new Error(`socket closed after ${SECRET}`));
    const done = await run("failure");
    expect(done.state).toBe("failed");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(await filesHolding(SECRET)).toEqual(["variables.json"]);
  });

  it("needs the owner's authority when it runs", async () => {
    mocks.role = "operator";
    const done = await run("operator");
    expect(done.state).toBe("failed");
    expect(done.error).toBe("workflow requires exec authority");
    expect(mocks.fetch).not.toHaveBeenCalled();
  });
});
