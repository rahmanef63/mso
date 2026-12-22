import { beforeEach, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

const mocks = vi.hoisted(() => ({ role: "owner", prior: vi.fn(), graph: vi.fn(), start: vi.fn(), project: vi.fn(), scripts: vi.fn() }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => ({ role: mocks.role, session: { device_id: "fixture-device" } }) }));
vi.mock("@/lib/agent/session-store", async (original) => ({ ...await original<object>(), createAgentSession: async () => ({ id: "session-1" }) }));
vi.mock("@/lib/workflow/graph-store", async (original) => ({ ...await original<object>(), getWorkflowGraph: mocks.graph }));
vi.mock("@/lib/workflow/graph-run-store", async (original) => ({ ...await original<object>(), readWorkflowGraphRun: mocks.prior }));
vi.mock("@/lib/workflow/graph-authority", async (original) => ({ ...await original<object>(), requireWorkflowReceiptAuthority: async () => undefined }));
vi.mock("@/lib/workflow/graph-engine", async (original) => ({ ...await original<object>(), startWorkflowGraph: mocks.start }));
vi.mock("@/lib/host/projects-api", async (original) => ({ ...await original<object>(), resolveProjectHint: mocks.project }));
vi.mock("@/lib/orchestration/repo-memory-artifacts", async (original) => ({ ...await original<object>(), listAutomationScripts: mocks.scripts }));
vi.mock("@/lib/mcp/capability-runtime", () => ({ msoCapabilityRuntime: {} }));
vi.mock("@/lib/mcp/tools", () => ({ TOOLS_BY_NAME: new Map() }));
const { GET, POST } = await import("./route");

beforeEach(() => {
  vi.clearAllMocks(); mocks.role = "owner";
  mocks.start.mockResolvedValue({ id: "run-2", state: "running" });
  mocks.project.mockResolvedValue({ id: "p", path: "/p", matchedBy: "id" }); mocks.scripts.mockResolvedValue([]);
});

it("retries the branch that ran, not the manual trigger, when a webhook or schedule started the run", async () => {
  mocks.prior.mockResolvedValue({ id: "run-1", state: "failed", graphId: "g", graphRevision: "r", runtimeInput: { body: 1 }, trigger: { type: "webhook", nodeId: "hook", receivedAt: "x" } });
  mocks.graph.mockResolvedValue({ id: "g", name: "G", revision: "r" });
  const response = await POST(new MsoRequest("http://localhost/api/v1/workflows", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "run_retry", run_id: "run-1" }) }));
  expect(response.status).toBe(200);
  expect(mocks.start.mock.calls[0]![6]).toMatchObject({ type: "manual", nodeId: "hook" });
});

it("hides project automation scripts from a viewer, like the rest of the project directory", async () => {
  const get = () => GET(new MsoRequest("http://localhost/api/v1/workflows?scripts=1&project=p"));
  mocks.role = "viewer"; expect((await get()).status).toBe(403); expect(mocks.project).not.toHaveBeenCalled();
  mocks.role = "operator"; expect((await get()).status).toBe(200);
});
