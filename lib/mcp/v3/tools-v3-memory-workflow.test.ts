import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Scope } from "@/lib/capabilities/scope";

const state = vi.hoisted(() => ({
  audit: [] as Array<Record<string, unknown>>,
  activity: [] as Array<Record<string, unknown>>,
}));

vi.mock("@/lib/host/audit-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  audit: (entry: Record<string, unknown>) => {
    state.audit.push(entry);
    return Promise.resolve();
  },
}));
vi.mock("@/lib/host/fs-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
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
vi.mock("@/lib/capabilities/activity", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  newActivityId: () => "act-test",
  activityTarget: () => undefined,
  recordCapabilityActivity: (entry: Record<string, unknown>) => {
    state.activity.push(entry);
    return Promise.resolve();
  },
}));

const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { createCapabilityRegistry } = await import("@/lib/capabilities/registry");
const { V3_MEMORY_TOOL } = await import("./tools-v3-memory");
const { V3_WORKFLOW_TOOL } = await import("./tools-v3-workflow");

const registry = createCapabilityRegistry([V3_MEMORY_TOOL, V3_WORKFLOW_TOOL]);
const tool = (name: string) => {
  const found = registry.getTool(name);
  if (!found) throw new Error(`missing tool ${name}`);
  return found;
};
const call = (name: string, args: Record<string, unknown>, scope: Scope) =>
  executeCapabilityCall({ tool: tool(name), args, scope, actor: `mcp:test:${name}` });

const MEMORY_ALIASES = [
  ["memory.agent.read", "agent_memory_read"],
  ["memory.agent.search", "agent_memory_search"],
  ["memory.agent.remember", "agent_memory_remember"],
  ["memory.agent.forget", "agent_memory_forget"],
  ["memory.project.search", "project_memory_search"],
  ["memory.project.upsert", "project_memory_upsert"],
  ["memory.knowledge.get", "project_knowledge_get"],
  ["memory.knowledge.set", "project_knowledge_set"],
] as const;

const WORKFLOW_ALIASES = [
  ["workflow.start", "workflow_start"],
  ["workflow.finish", "workflow_finish"],
  ["workflow.cancel", "workflow_cancel"],
  ["workflow.graph", "workflow_graph"],
  ["workflow.status", "workflow_status"],
  ["workflow.flow.catalog", "flow_catalog"],
  ["workflow.flow.run", "flow_run"],
  ["workflow.flow.manage", "flow_manage"],
  ["workflow.flow.status", "flow_status"],
  ["workflow.pipeline.read", "read_pipeline"],
  ["workflow.jev.propose", "jev_action"],
] as const;

beforeEach(() => {
  state.audit.length = 0;
  state.activity.length = 0;
});

describe("V3 memory and workflow tools", () => {
  it("registers all 19 legacy aliases uniquely and publishes concise descriptions", () => {
    const expected = [...MEMORY_ALIASES, ...WORKFLOW_ALIASES];
    expect(expected).toHaveLength(19);
    expect(new Set(expected.map(([id]) => id)).size).toBe(19);
    expect(new Set(expected.map(([, legacy]) => legacy)).size).toBe(19);
    const actions = registry.listActions();
    expect(actions).toHaveLength(21);
    const aliases = actions.flatMap((entry) => entry.spec.legacyAliases ?? []);
    expect(aliases).toHaveLength(19);
    expect(new Set(aliases).size).toBe(19);
    for (const [id, legacy] of expected) {
      expect(registry.findByLegacyAlias(legacy)?.spec.id, legacy).toBe(id);
      expect(registry.findById(id)?.spec.legacyAliases, id).toContain(legacy);
    }
    expect(registry.findByLegacyAlias("jev_action")?.spec.id).toBe("workflow.jev.propose");
    expect(registry.findById("workflow.jev.execute")?.spec.legacyAliases).toBeUndefined();
    expect(registry.findById("workflow.jev.metrics")?.spec.legacyAliases).toBeUndefined();
    expect(V3_MEMORY_TOOL.name).toBe("mso_memory");
    expect(V3_WORKFLOW_TOOL.name).toBe("mso_workflow");
    expect(V3_MEMORY_TOOL.category).toBe("memory");
    expect(V3_WORKFLOW_TOOL.category).toBe("workflow");
    for (const row of [V3_MEMORY_TOOL, V3_WORKFLOW_TOOL]) {
      expect(row.description).not.toContain("\u2014");
      const words = row.description.split(/\s+/).filter(Boolean).length;
      expect(words).toBeGreaterThanOrEqual(40);
      expect(words).toBeLessThanOrEqual(65);
    }
  });

  it("denies privileged actions to a read token before handlers run", async () => {
    const denied: Array<[string, string, Scope]> = [
      ["mso_memory", "agent.remember", "write"],
      ["mso_memory", "agent.forget", "write"],
      ["mso_memory", "project.upsert", "write"],
      ["mso_memory", "knowledge.set", "write"],
      ["mso_workflow", "start", "write"],
      ["mso_workflow", "finish", "write"],
      ["mso_workflow", "cancel", "write"],
      ["mso_workflow", "graph", "exec"],
      ["mso_workflow", "flow.run", "exec"],
      ["mso_workflow", "flow.manage", "write"],
    ];
    for (const [name, action, scope] of denied) {
      const result = await call(name, { action }, "read");
      expect(result, `${name}.${action}`).toMatchObject({ kind: "error" });
      expect((result as { message: string }).message).toContain(`needs "${scope}"`);
    }
    // Legacy jev_action is read-scoped because it only scores candidates and runs safe reads.
    expect(registry.findById("workflow.jev.propose")?.spec.scope).toBe("read");
    expect(registry.findById("workflow.jev.execute")?.spec.scope).toBe("read");
    expect(registry.findById("workflow.jev.metrics")?.spec.scope).toBe("read");
  });

  it("hides workflow.status from the default action enum while keeping it registered", () => {
    const schema = tool("mso_workflow").inputSchema as {
      properties: { action?: { enum?: string[] } };
    };
    const visible = schema.properties.action?.enum ?? [];
    expect(visible).toContain("start");
    expect(visible).toContain("flow.manage");
    expect(visible).not.toContain("status");
    expect(registry.findById("workflow.status")?.spec.hiddenInDefault).toBe(true);
    expect(registry.findById("workflow.status")?.actionName).toBe("status");
  });

  it("fails closed with -32602 for missing, unknown, prototype, and unmapped actions", async () => {
    for (const name of ["mso_memory", "mso_workflow"]) {
      for (const args of [{}, { action: "__proto__" }, { action: "constructor" }, { action: "unknown" }, { action: 7 }]) {
        const result = await call(name, args as Record<string, unknown>, "exec");
        expect(result, `${name}:${JSON.stringify(args)}`).toMatchObject({ kind: "protocol_error", code: -32602 });
      }
    }
    const missingCases: Array<[string, Record<string, unknown>, Scope]> = [
      ["mso_workflow", { action: "graph" }, "exec"],
      ["mso_workflow", { action: "flow.manage", project: "p", flow: "f", revision: "r" }, "write"],
      ["mso_workflow", { action: "start" }, "write"],
      ["mso_workflow", { action: "jev.execute" }, "read"],
    ];
    for (const [name, args, scope] of missingCases) {
      const result = await call(name, args, scope);
      expect(result, JSON.stringify(args)).toMatchObject({ kind: "protocol_error", code: -32602 });
    }
  });
});
