import { describe, expect, it, vi } from "vitest";
import type { Scope } from "@/lib/capabilities/scope";
import type { CapabilityTool } from "@/lib/capabilities/tool";

vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn(async () => undefined) }));
vi.mock("@/lib/host/fs-api", () => ({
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

const { createCapabilityRegistry } = await import("@/lib/capabilities/registry");
const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { V3_SESSION_TOOL } = await import("./tools-v3-session");
const { V3_AGENT_TOOL } = await import("./tools-v3-agent");
const { V3_A2A_TOOL } = await import("./tools-v3-a2a");

const EXPECTED = [
  ["agent_session_current", "session.current"],
  ["agent_sessions_list", "session.list"],
  ["agent_session_open", "session.open"],
  ["agent_session_resume", "session.resume"],
  ["agent_session_rename", "session.rename"],
  ["agent_session_note", "session.note"],
  ["agent_session_flow", "session.flow"],
  ["agent_session_action_resolve", "session.action_resolve"],
  ["todo_write", "session.todo_write"],
  ["session_artifacts", "session.artifacts.list"],
  ["session_artifact_register", "session.artifacts.register"],
  ["session_artifacts_cleanup", "session.artifacts.cleanup"],
  ["agent_subagent_run", "agent.subagent.run"],
  ["agent_subagent_start", "agent.subagent.start"],
  ["agent_subagent_status", "agent.subagent.status"],
  ["agent_subagent_cancel", "agent.subagent.cancel"],
  ["project_agent_run", "agent.project.run"],
  ["project_agent_status", "agent.project.status"],
  ["local_agents_list", "agent.local.list"],
  ["local_agent_standby", "agent.local.standby"],
  ["local_agent_message_send", "agent.local.send"],
  ["local_agent_request", "agent.local.request"],
  ["local_agent_request_wait", "agent.local.request_wait"],
  ["local_agent_reply", "agent.local.reply"],
  ["local_agent_inbox", "agent.local.inbox"],
  ["local_agent_inbox_acknowledge", "agent.local.inbox_ack"],
  ["a2a_agents_list", "a2a.list"],
  ["a2a_agent_discover", "a2a.discover"],
  ["a2a_agent_register", "a2a.register"],
  ["a2a_agent_remove", "a2a.remove"],
  ["a2a_message_send", "a2a.send"],
  ["a2a_task_get", "a2a.task_get"],
  ["a2a_task_cancel", "a2a.task_cancel"],
  ["a2a_handoff", "a2a.handoff"],
] as const;

const tools = [V3_SESSION_TOOL, V3_AGENT_TOOL, V3_A2A_TOOL];
const registry = createCapabilityRegistry(tools);

describe("V3 session, agent and A2A aliases", () => {
  it("registers all 34 unique legacy aliases with exact capability ids", () => {
    expect(EXPECTED).toHaveLength(34);
    expect(new Set(EXPECTED.map(([alias]) => alias)).size).toBe(34);
    expect(registry.listActions()).toHaveLength(34);
    expect(registry.listTools().map((tool) => tool.name)).toEqual(["mso_session", "mso_agent", "mso_a2a"]);
    expect(registry.listTools().map((tool) => tool.category)).toEqual(["session", "agent", "a2a"]);
    for (const [alias, id] of EXPECTED) {
      const entry = registry.findByLegacyAlias(alias);
      expect(entry?.spec.id, alias).toBe(id);
      expect(entry?.spec.legacyAliases, alias).toContain(alias);
    }
  });
});

describe("V3 per-action scope enforcement", () => {
  it("denies under-scoped calls before handlers run", async () => {
    const denied: Array<[CapabilityTool, string, Scope]> = [
      [V3_SESSION_TOOL, "open", "read"],
      [V3_SESSION_TOOL, "note", "read"],
      [V3_SESSION_TOOL, "artifacts.register", "read"],
      [V3_AGENT_TOOL, "subagent.run", "read"],
      [V3_AGENT_TOOL, "subagent.run", "write"],
      [V3_AGENT_TOOL, "local.send", "read"],
      [V3_A2A_TOOL, "register", "read"],
      [V3_A2A_TOOL, "send", "read"],
      [V3_A2A_TOOL, "send", "write"],
      [V3_A2A_TOOL, "handoff", "read"],
    ];
    for (const [tool, action, scope] of denied) {
      const result = await executeCapabilityCall({ tool, args: { action }, scope, actor: "mcp:test" });
      expect(result.kind, `${tool.name}.${action} ${scope}`).toBe("error");
      expect((result as { message?: string }).message, `${tool.name}.${action}`).toContain("needs");
    }
  });
});

describe("V3 invalid action rejection", () => {
  it("rejects unknown, prototype and missing actions with protocol errors", async () => {
    for (const tool of tools) {
      for (const args of [{ action: "nope" }, { action: "__proto__" }, {}]) {
        const result = await executeCapabilityCall({ tool, args, scope: "exec", actor: "mcp:test" });
        expect(result, `${tool.name} ${JSON.stringify(args)}`).toMatchObject({ kind: "protocol_error", code: -32602 });
      }
    }
  });
});
