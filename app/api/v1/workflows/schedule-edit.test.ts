import { beforeEach, describe, expect, it, vi } from "vitest";
import { MsoRequest } from "@/lib/http/mso-fetch";

type LimitsApi = typeof import("@/lib/host/limits-api");
type ScheduleStore = typeof import("@/lib/workflow/schedule-store");
type GraphStore = typeof import("@/lib/workflow/graph-store");

const mocks = vi.hoisted(() => ({ role: "owner" as string | null, limited: vi.fn(), edit: vi.fn(), list: vi.fn() }));
vi.mock("@/lib/auth/require-session", () => ({ getSessionContext: async () => mocks.role ? { role: mocks.role, session: { device_id: "fixture-device" } } : null }));
vi.mock("@/lib/host/limits-api", async (original) => ({ ...await original<LimitsApi>(), rateLimited: mocks.limited }));
vi.mock("@/lib/workflow/schedule-store", async (original) => ({ ...await original<ScheduleStore>(), setWorkflowScheduleConfig: mocks.edit }));
vi.mock("@/lib/workflow/graph-store", async (original) => ({ ...await original<GraphStore>(), listWorkflowGraphs: mocks.list }));
vi.mock("@/lib/mcp/scope", () => ({ maxScope: () => "exec" }));
vi.mock("@/lib/mcp/capability-runtime", () => ({ msoCapabilityRuntime: {} }));
vi.mock("@/lib/mcp/tools", () => ({ TOOLS_BY_NAME: new Map() }));

const { POST, GET } = await import("./route");
const revision = "a".repeat(64);
const post = (body: Record<string, unknown>) => new MsoRequest("http://localhost/api/v1/workflows", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const scheduleNode = (config: Record<string, unknown> = { mode: "cron", cron: "0 8 * * *", timezone: "Asia/Jakarta", dayMatch: "or" }) =>
  ({ id: "when", name: "Scheduled time", type: "schedule", position: { x: 0, y: 0 }, config });

beforeEach(() => {
  vi.clearAllMocks();
  mocks.role = "owner";
  mocks.limited.mockReturnValue(false);
  mocks.edit.mockResolvedValue({ id: "graph-1", revision: "b".repeat(64) });
  mocks.list.mockResolvedValue([]);
});

describe("saved schedule cadence edit", () => {
  it("forwards the caller's expected revision so the server still owns concurrency", async () => {
    const response = await POST(post({ action: "schedule_update", graph_id: "graph-1", expected_revision: revision, node_id: "when", config: { mode: "interval", everyMinutes: 45 } }));
    expect(response.status).toBe(200);
    expect(mocks.edit).toHaveBeenCalledWith("web:fixture-device", "graph-1", revision, "when", { mode: "interval", everyMinutes: 45 });
  });

  it("answers 409 when the revision moved and 400 for a missing config", async () => {
    mocks.edit.mockRejectedValueOnce(new Error("workflow graph revision changed; refresh before editing"));
    expect((await POST(post({ action: "schedule_update", graph_id: "graph-1", expected_revision: revision, node_id: "when", config: { mode: "interval", everyMinutes: 45 } }))).status).toBe(409);
    const missing = await POST(post({ action: "schedule_update", graph_id: "graph-1", expected_revision: revision, node_id: "when" }));
    expect(missing.status).toBe(400);
  });

  it("requires an operator, matching the pause/resume surface", async () => {
    mocks.role = "viewer";
    const response = await POST(post({ action: "schedule_update", graph_id: "graph-1", expected_revision: revision, node_id: "when", config: { mode: "interval", everyMinutes: 45 } }));
    expect(response.status).toBe(403);
    expect(mocks.edit).not.toHaveBeenCalled();
  });
});

describe("next run preview", () => {
  it("reports the next firing minute per saved schedule and nothing for a paused one", async () => {
    mocks.list.mockResolvedValue([{ id: "graph-1", metadata: {}, nodes: [scheduleNode(), { ...scheduleNode({ mode: "interval", everyMinutes: 15 }), id: "when2", disabled: true }] }]);
    const response = await GET(new MsoRequest(`http://localhost/api/v1/workflows?schedule_next=1`));
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(Object.keys(body.next)).toEqual(["graph-1"]);
    expect(body.next["graph-1"].when).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/);
    expect(body.next["graph-1"].when2).toBeNull();
  });

  it("returns an empty map when no graph has a schedule", async () => {
    const response = await GET(new MsoRequest("http://localhost/api/v1/workflows?schedule_next=1"));
    await expect(response.json()).resolves.toEqual({ next: {} });
  });
});
