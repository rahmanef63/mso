import { describe, expect, it, vi } from "vitest";
import type { Scope } from "@/lib/capabilities/scope";

vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/host/fs-api", async (orig) => ({
  ...(await orig<object>()),
  withIsolatedFilesystem: async <T>(_root: string | undefined, fn: () => Promise<T>) => fn(),
}));
vi.mock("@/lib/agent/session-store", () => ({
  maybeAutoTitleAgentSession: vi.fn(async () => undefined),
  appendAgentSessionEvent: vi.fn(async () => undefined),
}));
vi.mock("@/lib/agent/local-agent-presence", () => ({ touchLocalAgentPresence: vi.fn(async () => undefined) }));
vi.mock("@/lib/workflow", () => ({
  activeWorkflowForActor: vi.fn(async () => null),
  recordWorkflowStep: vi.fn(async () => undefined),
  replayHandlesFromResult: vi.fn(() => []),
}));
vi.mock("@/lib/tenancy/capability", () => ({ tenantCapabilityPlan: vi.fn(async () => null) }));
vi.mock("@/lib/capabilities/activity", () => ({
  newActivityId: () => "act-test",
  activityTarget: () => undefined,
  recordCapabilityActivity: vi.fn(async () => undefined),
}));

const { dispatch } = await import("@/lib/mcp/dispatch");
const { V3_HELP_TOOL } = await import("./catalog");

type HelpResponse = {
  error?: { code: number; message: string };
  isError?: boolean;
  text: string;
  data?: {
    tools?: Array<{ tool: string; actions: Array<{ action: string; scope: string }> }>;
    matches?: Array<{
      tool: string; action: string; scope: string; required_args: string[];
      example: Record<string, unknown>; related_actions: string[];
    }>;
  };
};

async function help(args: Record<string, unknown>, scope: Scope = "exec"): Promise<HelpResponse> {
  const response = await dispatch(
    { id: 1, method: "tools/call", params: { name: "mso_help", arguments: args } },
    scope,
    "mcp:help-qa",
  );
  if (response.error) return { error: response.error as { code: number; message: string }, text: "" };
  const result = response.result as { isError?: boolean; content?: Array<{ text?: string }> };
  const text = result.content?.[0]?.text ?? "";
  let data: HelpResponse["data"];
  try { data = (JSON.parse(text) as { data?: HelpResponse["data"] }).data; } catch { data = undefined; }
  return { isError: result.isError, text, data };
}

describe("mso_help progressive disclosure", () => {
  it("returns only the requested topic actions, not the entire registry", async () => {
    const response = await help({ topic: "terminal" });
    expect(response.error).toBeUndefined();
    expect(response.isError).toBeUndefined();
    expect(response.data?.tools).toHaveLength(1);
    const terminal = response.data!.tools![0];
    expect(terminal.tool).toBe("mso_terminal");
    const actions = terminal.actions.map((entry) => entry.action);
    expect(actions).toContain("read");
    expect(actions).toContain("execute");
    expect(actions).not.toContain("snapshot");
    expect(actions).not.toContain("lookup");
    expect(response.data?.matches).toBeUndefined();
  });

  it("answers a tool plus action lookup with required args, example, scope and related actions", async () => {
    const response = await help({ tool: "mso_terminal", action: "execute" });
    expect(response.error).toBeUndefined();
    expect(response.isError).toBeUndefined();
    expect(response.data?.matches).toBeUndefined();
    expect(response.data).toMatchObject({
      tool: "mso_terminal",
      action: "execute",
      scope: "exec",
      required_args: ["command"],
      example: expect.any(Object),
      related_actions: expect.arrayContaining(["read", "write"]),
    });
  });

  it.each(["cek htop laptopku", "check WSL memory usage"])("recommends mso_system snapshot as top match for %s", async (query) => {
    const response = await help({ query });
    expect(response.error).toBeUndefined();
    expect(response.data?.matches?.[0], query).toMatchObject({ tool: "mso_system", action: "snapshot" });
  });

  it("recommends mso_terminal read for a README request", async () => {
    const response = await help({ query: "baca readme project ini" });
    expect(response.error).toBeUndefined();
    expect(response.data?.matches?.[0]).toMatchObject({ tool: "mso_terminal", action: "read" });
  });

  it("hides write and execute actions from a read-scope topic lookup", async () => {
    const response = await help({ topic: "terminal" }, "read");
    expect(response.error).toBeUndefined();
    expect(response.data?.tools).toHaveLength(1);
    const actions = response.data!.tools![0].actions;
    expect(actions.map((entry) => entry.action)).toContain("read");
    expect(actions.map((entry) => entry.action)).not.toContain("execute");
    expect(actions.map((entry) => entry.action)).not.toContain("write");
    expect(actions.every((entry) => entry.scope === "read")).toBe(true);
  });

  it("returns a clean NOT_FOUND error for unknown tools and actions", async () => {
    await expect(V3_HELP_TOOL.run({ tool: "nope", action: "x" }, { scope: "exec" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(V3_HELP_TOOL.run({ tool: "mso_terminal", action: "nope" }, { scope: "exec" })).rejects.toMatchObject({ code: "NOT_FOUND" });
    const unknownTool = await help({ tool: "no_such_tool" });
    expect(unknownTool.error).toBeUndefined();
    expect(unknownTool.isError).toBe(true);
    expect(unknownTool.text).toMatch(/no tools matched|unknown tool|NOT_FOUND/i);
    const unknownAction = await help({ tool: "mso_terminal", action: "no_such_action" });
    expect(unknownAction.error, "unknown lookup action must not surface as a V3 protocol error").toBeUndefined();
    expect(unknownAction.isError).toBe(true);
    expect(unknownAction.text).toMatch(/unknown action|NOT_FOUND/i);
  });
});
