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
vi.mock("@/lib/host/projects-api", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  listProjects: vi.fn(async () => ({ projects: [], scan: { truncated: false } })),
  resolveProjectHint: vi.fn(async () => ({
    id: "root/widget",
    name: "widget",
    path: "/tmp/widget",
    rootId: "root",
    root: "/tmp",
    aliases: [],
    matchedBy: "id",
  })),
  projectCapabilities: vi.fn(async () => ({})),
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
const { V3_PROJECT_TOOL } = await import("./tools-v3-project");
const { V3_DATABASE_TOOL, V3_MCP_TOOL } = await import("./tools-v3-database-mcp");

const registry = createCapabilityRegistry([V3_PROJECT_TOOL, V3_DATABASE_TOOL, V3_MCP_TOOL]);
const tool = (name: string) => {
  const found = registry.getTool(name);
  if (!found) throw new Error(`missing tool ${name}`);
  return found;
};
const call = (name: string, args: Record<string, unknown>, scope: Scope) =>
  executeCapabilityCall({ tool: tool(name), args, scope, actor: `mcp:test:${name}` });

const LEGACY_ALIASES = [
  "projects_list",
  "project_get",
  "project_candidate_search",
  "project_capabilities",
  "project_changes_list",
  "project_diff",
  "project_asset_attach",
  "project_script_run",
  "project_function_call",
  "project_database_status",
  "project_database_tools",
  "project_database_query",
  "project_database_call",
  "project_mcp_manage",
  "project_mcp_tools",
  "project_mcp_call",
];

beforeEach(() => {
  state.audit.length = 0;
  state.activity.length = 0;
});

describe("V3 project, database and MCP tools", () => {
  it("registers all 16 unique legacy aliases", () => {
    const actions = registry.listActions();
    const aliases = actions.flatMap((entry) => entry.spec.legacyAliases ?? []);
    expect(aliases).toHaveLength(16);
    expect(new Set(aliases).size).toBe(16);
    expect([...aliases].sort()).toEqual([...LEGACY_ALIASES].sort());
    for (const alias of LEGACY_ALIASES) expect(registry.findByLegacyAlias(alias)?.spec.id).toBeTruthy();
    expect(actions).toHaveLength(18);
    expect(registry.findByLegacyAlias("project_mcp_manage")?.spec.id).toBe("mcp.inspect");
    expect(registry.findById("database.query")?.spec.audit).toEqual({ action: "exec.run", targetArg: "project" });
  });

  it("publishes concise descriptions without em dashes", () => {
    const expected: Array<[string, string]> = [
      ["mso_project", "project"],
      ["mso_database", "database"],
      ["mso_mcp", "mcp"],
    ];
    for (const [name, category] of expected) {
      const row = tool(name);
      expect(row.category).toBe(category);
      expect(row.description).not.toContain("\u2014");
      const words = row.description.split(/\s+/).filter(Boolean).length;
      expect(words).toBeGreaterThanOrEqual(40);
      expect(words).toBeLessThanOrEqual(65);
    }
  });

  it("allows read-scoped project discovery and maps project_id to project", async () => {
    const list = await call("mso_project", { action: "list" }, "read");
    expect(list).toMatchObject({ kind: "success", result: { ok: true, action: "list" } });

    const byProject = await call("mso_project", { action: "capabilities", project: "root/widget" }, "read");
    expect(byProject).toMatchObject({ kind: "success", result: { ok: true, action: "capabilities" } });

    const byAlias = await call("mso_project", { action: "capabilities", project_id: "root/widget" }, "read");
    expect(byAlias).toMatchObject({ kind: "success", result: { ok: true, action: "capabilities" } });

    const { resolveProjectHint } = await import("@/lib/host/projects-api");
    expect(resolveProjectHint).toHaveBeenCalledWith("root/widget");
    expect(resolveProjectHint).toHaveBeenCalledTimes(2);

    const conflict = await call(
      "mso_project",
      { action: "capabilities", project: "root/widget", project_id: "root/other" },
      "read",
    );
    expect(conflict).toMatchObject({ kind: "protocol_error", code: -32602 });
  });

  it("denies write and exec project actions to a read token", async () => {
    const attach = await call(
      "mso_project",
      { action: "asset_attach", project: "root/widget", artifact_id: "a1", relative_path: "x.png" },
      "read",
    );
    expect(attach).toMatchObject({ kind: "error" });
    expect((attach as { message: string }).message).toContain('mso_project.asset_attach needs "write"');

    const fn = await call(
      "mso_project",
      { action: "function_call", project: "root/widget", name: "capture_scene", input: {} },
      "read",
    );
    expect(fn).toMatchObject({ kind: "error" });
    expect((fn as { message: string }).message).toContain('mso_project.function_call needs "exec"');
  });

  it("denies exec database and project MCP actions to read and write tokens", async () => {
    const cases: Array<[string, Record<string, unknown>, string]> = [
      ["mso_database", { action: "status", project: "root/widget" }, "mso_database.status"],
      ["mso_database", { action: "query", project_id: "root/widget", arguments: {} }, "mso_database.query"],
      ["mso_mcp", { action: "tools", project: "root/widget", server: "local" }, "mso_mcp.tools"],
      ["mso_mcp", { action: "call", project: "root/widget", server: "local", tool: "t" }, "mso_mcp.call"],
    ];
    for (const scope of ["read", "write"] as const) {
      for (const [name, args, label] of cases) {
        const result = await call(name, args, scope);
        expect(result, `${label}@${scope}`).toMatchObject({ kind: "error" });
        expect((result as { message: string }).message).toContain(`${label} needs "exec"`);
      }
    }
  });

  it("denies MCP manage mutations to a read token", async () => {
    for (const action of ["upsert", "delete"] as const) {
      const result = await call(
        "mso_mcp",
        { action, project_id: "root/widget", server: "local", revision: "rev-1" },
        "read",
      );
      expect(result).toMatchObject({ kind: "error" });
      expect((result as { message: string }).message).toContain(`mso_mcp.${action} needs "write"`);
    }
  });

  it("fails closed with -32602 for missing or invalid actions", async () => {
    for (const name of ["mso_project", "mso_database", "mso_mcp"]) {
      for (const args of [{}, { action: "__proto__" }, { action: "constructor" }, { action: "unknown" }, { action: 7 }]) {
        const result = await call(name, args as Record<string, unknown>, "exec");
        expect(result, `${name}:${JSON.stringify(args)}`).toMatchObject({ kind: "protocol_error", code: -32602 });
      }
    }
  });
});
