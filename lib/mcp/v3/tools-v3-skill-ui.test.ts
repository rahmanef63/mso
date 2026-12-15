import { describe, expect, it, vi } from "vitest";
import type { Scope } from "@/lib/capabilities/scope";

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

const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { createCapabilityRegistry } = await import("@/lib/capabilities/registry");
const { V3_SKILL_TOOL, V3_UI_TOOL } = await import("./tools-v3-skill-ui");
const { V3_ORGANIZATION_TOOL, V3_FORGE_TOOL } = await import("./tools-v3-org-forge");

const TOOLS = [V3_SKILL_TOOL, V3_UI_TOOL, V3_ORGANIZATION_TOOL, V3_FORGE_TOOL];
const registry = createCapabilityRegistry(TOOLS);
const call = (toolName: string, args: Record<string, unknown>, scope: Scope) =>
  executeCapabilityCall({ tool: registry.getTool(toolName)!, args, scope, actor: "mcp:v3-skill-ui-test" });

const ALIASES: Array<[string, string, string]> = [
  ["skill.list", "skills_list", "mso_skill"],
  ["skill.search", "skills_search", "mso_skill"],
  ["skill.read", "skills_read", "mso_skill"],
  ["ui.render_list", "render_mso_list", "mso_ui"],
  ["ui.render_block", "render_mso_block", "mso_ui"],
  ["ui.render_page", "render_mso_page", "mso_ui"],
  ["ui.render_surface", "render_mso_surface", "mso_ui"],
  ["ui.surface_apps", "mso_surface_apps_list", "mso_ui"],
  ["ui.native_probe", "mso_native_ui_probe", "mso_ui"],
  ["organization.chart", "organization_chart", "mso_organization"],
  ["organization.manage", "organization_manage", "mso_organization"],
  ["forge.candidates", "tool_forge_candidates", "mso_forge"],
  ["forge.propose", "tool_forge_propose", "mso_forge"],
  ["forge.evaluate", "tool_forge_evaluate", "mso_forge"],
  ["forge.promote", "tool_forge_promote", "mso_forge"],
];

describe("V3 skill, UI, organization and forge tools", () => {
  it("registers all 15 legacy aliases uniquely with the expected categories and descriptions", () => {
    const entries = registry.listActions();
    expect(entries).toHaveLength(15);
    const aliases = entries.flatMap((entry) => entry.spec.legacyAliases ?? []);
    expect(aliases).toHaveLength(15);
    expect(new Set(aliases).size).toBe(15);
    for (const [id, legacy, toolName] of ALIASES) {
      const entry = registry.findByLegacyAlias(legacy);
      expect(entry?.spec.id, legacy).toBe(id);
      expect(entry?.tool.name, legacy).toBe(toolName);
      expect(registry.findById(id)?.spec.legacyAliases, id).toContain(legacy);
    }
    expect(V3_SKILL_TOOL.category).toBe("skill");
    expect(V3_UI_TOOL.category).toBe("ui");
    expect(V3_ORGANIZATION_TOOL.category).toBe("organization");
    expect(V3_FORGE_TOOL.category).toBe("forge");
    for (const tool of TOOLS) {
      const words = tool.description.trim().split(/\s+/);
      expect(words.length).toBeGreaterThanOrEqual(35);
      expect(words.length).toBeLessThanOrEqual(65);
      expect(tool.description).not.toContain("\u2014");
    }
  });

  it("hides render_surface from the default action enum while keeping it callable", () => {
    const actionSchema = V3_UI_TOOL.inputSchema.properties.action as { enum?: string[] };
    expect(actionSchema.enum).not.toContain("render_surface");
    expect(actionSchema.enum).toEqual(["render_list", "render_block", "render_page", "surface_apps", "native_probe"]);
    expect(V3_UI_TOOL.actions?.render_surface?.hiddenInDefault).toBe(true);
    expect(registry.findById("ui.render_surface")?.actionName).toBe("render_surface");
  });

  it("maps organization manage actions and forge project_id through canonical properties", () => {
    const orgProps = V3_ORGANIZATION_TOOL.actions?.manage?.properties as Record<string, unknown>;
    expect(orgProps).toHaveProperty("manage_action");
    expect(orgProps).toHaveProperty("operation");
    expect(orgProps).not.toHaveProperty("action");
    const forgeProps = V3_FORGE_TOOL.actions?.propose?.properties as Record<string, unknown>;
    expect(forgeProps).toHaveProperty("project");
    expect(forgeProps).toHaveProperty("project_id");
    expect(V3_FORGE_TOOL.actions?.promote?.risk).toBe("destructive");
  });

  it("denies write and exec actions for a read token and exec actions for a write token", async () => {
    const readDenied: Array<[string, string, string]> = [
      ["mso_organization", "manage", '"write"'],
      ["mso_forge", "propose", '"write"'],
      ["mso_forge", "evaluate", '"exec"'],
      ["mso_forge", "promote", '"exec"'],
    ];
    for (const [toolName, action, needed] of readDenied) {
      const result = await call(toolName, { action }, "read");
      expect(result, `${toolName}.${action}`).toMatchObject({ kind: "error" });
      expect((result as { message: string }).message).toContain(`needs ${needed}`);
    }
    for (const action of ["evaluate", "promote"]) {
      const result = await call("mso_forge", { action }, "write");
      expect(result, `mso_forge.${action}`).toMatchObject({ kind: "error" });
      expect((result as { message: string }).message).toContain('needs "exec"');
    }
  });

  it("fails closed with -32602 for missing, unknown, prototype and malformed actions", async () => {
    const cases: Array<[string, Record<string, unknown>, Scope]> = [
      ["mso_skill", {}, "exec"],
      ["mso_ui", {}, "exec"],
      ["mso_organization", {}, "exec"],
      ["mso_forge", {}, "exec"],
      ["mso_skill", { action: "nope" }, "exec"],
      ["mso_ui", { action: "constructor" }, "exec"],
      ["mso_organization", { action: "__proto__" }, "exec"],
      ["mso_forge", { action: 42 }, "exec"],
      ["mso_ui", { action: "render_page", route: "" }, "read"],
      ["mso_organization", { action: "manage", expected_revision: "1" }, "write"],
      ["mso_forge", { action: "propose", recipe_id: "r", kind: "skill" }, "write"],
      ["mso_forge", { action: "promote", candidate_id: "c" }, "exec"],
    ];
    for (const [toolName, args, scope] of cases) {
      const result = await call(toolName, args, scope);
      expect(result, JSON.stringify(args)).toMatchObject({ kind: "protocol_error", code: -32602 });
    }
  });
});
