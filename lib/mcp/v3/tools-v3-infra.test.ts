import { beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => {
  const managed: Array<Record<string, unknown>> = [];
  return {
    audit: [] as Array<Record<string, unknown>>,
    activity: [] as Array<Record<string, unknown>>,
    managed,
    vaultGet: vi.fn(async (project: string, note?: string) => ({ project, note })),
    vaultSync: vi.fn(async (project: string) => ({ project })),
    manage: vi.fn(async (args: Record<string, unknown>) => {
      managed.push(args);
      return { ok: true };
    }),
  };
});

vi.mock("@/lib/host/audit-api", () => ({
  audit: (entry: Record<string, unknown>) => { state.audit.push(entry); return Promise.resolve(); },
}));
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
  recordCapabilityActivity: (entry: Record<string, unknown>) => { state.activity.push(entry); return Promise.resolve(); },
}));
vi.mock("@/lib/host/agent-vault-api", () => ({
  getAgentVault: state.vaultGet,
  syncAgentVault: state.vaultSync,
}));
vi.mock("@/lib/infra/connection-dispatch", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/infra/connection-dispatch")>();
  return { ...actual, manageIntegrationAction: state.manage };
});

const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { createCapabilityRegistry } = await import("@/lib/capabilities/registry");
const { V3_INFRA_TOOL } = await import("./tools-v3-infra");
const { V3_INTEGRATION_TOOL, V3_VAULT_TOOL } = await import("./tools-v3-integration-vault");

const registry = createCapabilityRegistry([V3_INFRA_TOOL, V3_INTEGRATION_TOOL, V3_VAULT_TOOL]);
const call = (toolName: string, args: Record<string, unknown>, scope: "read" | "write" | "exec") =>
  executeCapabilityCall({ tool: registry.getTool(toolName)!, args, scope, actor: "mcp:v3-test" });

const ALIASES: Array<[string, string, string]> = [
  ["infra.providers", "infra_providers_list", "mso_infra"],
  ["infra.doctor", "infra_provider_doctor", "mso_infra"],
  ["infra.dokploy.projects", "dokploy_projects_list", "mso_infra"],
  ["infra.dokploy.apps", "dokploy_applications_list", "mso_infra"],
  ["infra.dokploy.project_ensure", "dokploy_project_ensure", "mso_infra"],
  ["infra.dokploy.env_upsert", "dokploy_application_public_env_upsert", "mso_infra"],
  ["infra.cloudflare.zones", "cloudflare_zones_list", "mso_infra"],
  ["infra.cloudflare.dns_upsert", "cloudflare_dns_upsert", "mso_infra"],
  ["infra.hostinger.dns_upsert", "hostinger_dns_upsert", "mso_infra"],
  ["integration.connections", "connections_list", "mso_integration"],
  ["integration.query", "integration_query", "mso_integration"],
  ["integration.manage", "integration_manage", "mso_integration"],
  ["integration.setup_open", "integration_setup_open", "mso_integration"],
  ["integration.execute", "integration_execute", "mso_integration"],
  ["vault.read", "project_agent_vault_read", "mso_vault"],
  ["vault.sync", "project_agent_vault_sync", "mso_vault"],
];

beforeEach(() => {
  state.audit.length = 0;
  state.activity.length = 0;
  state.managed.length = 0;
  state.vaultGet.mockClear();
  state.vaultSync.mockClear();
  state.manage.mockClear();
});

describe("V3 infra, integration and vault tools", () => {
  it("registers all 16 legacy aliases uniquely with the expected categories and schemas", () => {
    const entries = registry.listActions();
    expect(entries).toHaveLength(16);
    const aliases = entries.flatMap((entry) => entry.spec.legacyAliases ?? []);
    expect(aliases).toHaveLength(16);
    expect(new Set(aliases).size).toBe(16);
    for (const [id, legacy, toolName] of ALIASES) {
      const entry = registry.findByLegacyAlias(legacy);
      expect(entry?.spec.id, legacy).toBe(id);
      expect(entry?.tool.name, legacy).toBe(toolName);
      expect(registry.findById(id)?.spec.legacyAliases, id).toContain(legacy);
    }
    expect(V3_INFRA_TOOL.category).toBe("infra");
    expect(V3_INTEGRATION_TOOL.category).toBe("integration");
    expect(V3_VAULT_TOOL.category).toBe("vault");
    const words = V3_INFRA_TOOL.description.trim().split(/\s+/);
    expect(words.length).toBeGreaterThanOrEqual(40);
    expect(words.length).toBeLessThanOrEqual(65);
    const forbiddenKey = /(password|secret|token|apiKey|api_key|credential)$/i;
    for (const tool of [V3_INFRA_TOOL, V3_INTEGRATION_TOOL, V3_VAULT_TOOL]) {
      expect(tool.description).not.toContain("\u2014");
      expect(Object.keys(tool.inputSchema.properties).some((key) => forbiddenKey.test(key))).toBe(false);
      for (const spec of Object.values(tool.actions ?? {})) {
        expect(Object.keys(spec.properties ?? {}).some((key) => forbiddenKey.test(key))).toBe(false);
      }
    }
  });

  it("denies write and exec actions for a read token without touching handlers", async () => {
    const readDenied: Array<[string, string]> = [
      ["mso_infra", "cloudflare.dns_upsert"],
      ["mso_infra", "dokploy.env_upsert"],
      ["mso_infra", "hostinger.dns_upsert"],
      ["mso_integration", "manage"],
      ["mso_integration", "setup_open"],
      ["mso_integration", "execute"],
      ["mso_vault", "sync"],
    ];
    for (const [toolName, action] of readDenied) {
      const result = await call(toolName, { action }, "read");
      expect(result, `${toolName}.${action}`).toMatchObject({ kind: "error" });
      expect((result as { message: string }).message).toContain(`needs "`);
    }
    const writeDenied = await call("mso_integration", { action: "execute" }, "write");
    expect(writeDenied).toMatchObject({ kind: "error" });
    expect((writeDenied as { message: string }).message).toContain('needs "exec"');
    expect(state.manage).not.toHaveBeenCalled();
    expect(state.vaultSync).not.toHaveBeenCalled();
    expect(state.vaultGet).not.toHaveBeenCalled();
  });

  it("fails closed with -32602 for missing, unknown and prototype actions", async () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      ["mso_infra", {}],
      ["mso_integration", {}],
      ["mso_vault", {}],
      ["mso_infra", { action: "nope" }],
      ["mso_integration", { action: "constructor" }],
      ["mso_vault", { action: "__proto__" }],
      ["mso_vault", { action: 42 }],
      ["mso_integration", { action: "manage", confirm: true }],
      ["mso_vault", { action: "read" }],
    ];
    for (const [toolName, args] of cases) {
      const result = await call(toolName, args, "exec");
      expect(result, JSON.stringify(args)).toMatchObject({ kind: "protocol_error", code: -32602 });
    }
    expect(state.manage).not.toHaveBeenCalled();
    expect(state.vaultGet).not.toHaveBeenCalled();
  });

  it("maps manage_action and operation aliases without colliding with the V3 action key", async () => {
    const first = await call("mso_integration", { action: "manage", manage_action: "user.create", user: "alice", confirm: true }, "write");
    expect(first).toMatchObject({ kind: "success" });
    expect(state.managed.at(-1)).toEqual({ action: "user.create", user: "alice", confirm: true });
    const second = await call("mso_integration", { action: "manage", operation: "user.delete", user: "bob", confirm: true }, "write");
    expect(second).toMatchObject({ kind: "success" });
    expect(state.managed.at(-1)).toEqual({ action: "user.delete", user: "bob", confirm: true });
  });

  it("maps project_id aliases for vault read and sync through mocked host boundaries", async () => {
    const read = await call("mso_vault", { action: "read", project_id: "proj-fixture", note: "Snapshots/a.md" }, "read");
    expect(read).toMatchObject({ kind: "success" });
    expect(state.vaultGet).toHaveBeenCalledWith("proj-fixture", "Snapshots/a.md");
    const sync = await call("mso_vault", { action: "sync", project_id: "proj-fixture" }, "write");
    expect(sync).toMatchObject({ kind: "success" });
    expect(state.vaultSync).toHaveBeenCalledWith("proj-fixture");
  });
});
