import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";

const state = vi.hoisted(() => ({
  audit: [] as Array<Record<string, unknown>>,
  activity: [] as Array<Record<string, unknown>>,
  managedPower: vi.fn(async (id: string, action: string) => ({ id, action, installed: true, running: action !== "stop" })),
  managedList: vi.fn(async () => [{ id: "hermes", name: "Hermes", installed: true, running: true }]),
  managedLogs: vi.fn(async (id: string) => ({ available: true, entries: [`${id} log line`] })),
  setBrowser: vi.fn(async (on: boolean) => ({ installed: true, running: on, enabled: on })),
  browserStatus: vi.fn(async () => ({ installed: true, running: false, enabled: true })),
}));

vi.mock("@/lib/host/audit-api", () => ({
  audit: (entry: Record<string, unknown>) => { state.audit.push(entry); return Promise.resolve(); },
}));
vi.mock("@/lib/host/fs-api", async (orig) => ({
  ...(await orig<object>()),
  withIsolatedFilesystem: async <T>(_root: string | undefined, fn: () => Promise<T>) => fn(),
}));
vi.mock("@/lib/agent/session-store", async (orig) => ({
  ...(await orig<object>()),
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
vi.mock("@/lib/managed-apps/manager", () => ({
  listManagedApps: state.managedList,
  getManagedAppLogs: state.managedLogs,
  performManagedAppAction: state.managedPower,
}));
vi.mock("@/lib/camoufox/service", () => ({ camoufoxStatus: state.browserStatus, setCamoufoxEnabled: state.setBrowser }));
vi.mock("@/lib/host/screenshot-api", () => ({
  captureMsoScreen: vi.fn(async () => ({ data: "AA==", mimeType: "image/png", width: 1440, height: 900, shell: "macos" })),
}));
vi.mock("@/lib/host/temp-share-api", () => ({
  createTempShare: vi.fn(async () => ({ id: "share-test", expiresAt: Date.now() + 60_000, downloadsLeft: 5 })),
  tempShareUrl: (id: string, download?: boolean) => `https://preview.test/${id}${download ? "?download=1" : ""}`,
}));
vi.mock("@/lib/agent/artifact-session", async (orig) => ({
  ...(await orig<object>()),
  ownedArtifactSession: vi.fn(async () => null),
}));
vi.mock("@/lib/agent/artifacts", async (orig) => ({
  ...(await orig<object>()),
  saveSessionArtifact: vi.fn(async () => null),
}));
vi.mock("@/lib/agent/artifact-paths", async (orig) => ({
  ...(await orig<object>()),
  artifactPaths: vi.fn(() => ({ directory: "/tmp", relativePath: "unused" })),
}));

const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { createCapabilityRegistry } = await import("@/lib/capabilities/registry");
const { V3_SYSTEM_TOOL } = await import("./tools-v3-system");
const { V3_APPS_TOOL, V3_BROWSER_TOOL } = await import("./tools-v3-apps-browser");

const registry = createCapabilityRegistry([V3_SYSTEM_TOOL, V3_APPS_TOOL, V3_BROWSER_TOOL]);
const call = (toolName: string, args: Record<string, unknown>, scope: "read" | "write" | "exec") =>
  executeCapabilityCall({ tool: registry.getTool(toolName)!, args, scope, actor: "mcp:v3-system-test" });

const ALIASES: Array<[string, string, string]> = [
  ["system.stats", "sys_stats", "mso_system"],
  ["system.processes", "sys_processes", "mso_system"],
  ["system.vps_status", "vps_status", "mso_system"],
  ["apps.list", "apps_list", "mso_apps"],
  ["apps.logs", "apps_logs", "mso_apps"],
  ["apps.power", "apps_power", "mso_apps"],
  ["browser.status", "browser_status", "mso_browser"],
  ["browser.power", "browser_power", "mso_browser"],
  ["browser.capture", "screen_capture", "mso_browser"],
];

beforeEach(() => {
  state.audit.length = 0;
  state.activity.length = 0;
  state.managedPower.mockClear();
  state.managedList.mockClear();
  state.managedLogs.mockClear();
  state.setBrowser.mockClear();
  state.browserStatus.mockClear();
});

describe("mso_system, mso_apps and mso_browser V3 tools", () => {
  it("defaults mso_system to snapshot and returns all metrics in one call", async () => {
    const result = await call("mso_system", {}, "read");
    expect(result).toMatchObject({
      kind: "success",
      result: {
        ok: true,
        action: "snapshot",
        data: {
          host: expect.any(Object),
          cpu: expect.any(Object),
          memory: expect.any(Object),
          disks: expect.any(Array),
          gpu: expect.any(Object),
          top_cpu_processes: expect.any(Array),
          top_memory_processes: expect.any(Array),
          warnings: expect.any(Array),
        },
      },
    });
    expect(V3_SYSTEM_TOOL.defaultAction).toBe("snapshot");
  });

  it("read token succeeds on snapshot, apps.list, browser.status and browser.capture", async () => {
    const snapshot = await call("mso_system", { action: "snapshot" }, "read");
    expect(snapshot).toMatchObject({ kind: "success", result: { ok: true, action: "snapshot" } });
    const list = await call("mso_apps", { action: "list" }, "read");
    expect(list).toMatchObject({ kind: "success", result: { ok: true, action: "list", data: { apps: [{ id: "hermes" }] } } });
    const status = await call("mso_browser", { action: "status" }, "read");
    expect(status).toMatchObject({ kind: "success", result: { ok: true, action: "status", data: { installed: true, running: false, autostart: true } } });
    const capture = await call("mso_browser", { action: "capture" }, "read");
    expect(capture).toMatchObject({ kind: "success" });
    const direct = (capture as { result: { __mcpDirect?: boolean; content: Array<{ type: string; data?: string; mimeType?: string }> } }).result;
    expect(direct.__mcpDirect).toBe(true);
    expect(direct.content[0]).toMatchObject({ type: "image", data: "AA==", mimeType: "image/png" });
    expect(direct.content[1]?.type).toBe("text");
  });

  it("read token is denied on mso_apps.power and mso_browser.power", async () => {
    const appDenied = await call("mso_apps", { action: "power", app_id: "hermes", operation: "restart" }, "read");
    expect(appDenied).toMatchObject({ kind: "error", message: expect.stringContaining('mso_apps.power needs "write"') });
    const browserDenied = await call("mso_browser", { action: "power", on: true }, "read");
    expect(browserDenied).toMatchObject({ kind: "error", message: expect.stringContaining('mso_browser.power needs "exec"') });
    expect(state.managedPower).not.toHaveBeenCalled();
    expect(state.setBrowser).not.toHaveBeenCalled();
  });

  it("maps app id and operation aliases to legacy apps_logs and apps_power", async () => {
    const logs = await call("mso_apps", { action: "logs", app_id: "hermes" }, "read");
    expect(logs).toMatchObject({ kind: "success", result: { ok: true, action: "logs" } });
    expect(state.managedLogs).toHaveBeenCalledWith("hermes");
    const power = await call("mso_apps", { action: "power", app_id: "hermes", power_action: "restart" }, "write");
    expect(power).toMatchObject({ kind: "success", result: { ok: true, action: "power" } });
    expect(state.managedPower).toHaveBeenCalledWith("hermes", "restart");
  });

  it("rejects mismatched snapshot targets with TARGET_UNAVAILABLE", async () => {
    const result = await call("mso_system", { action: "snapshot", target: "windows" }, "read");
    expect(result).toMatchObject({ kind: "error", message: expect.stringContaining("TARGET_UNAVAILABLE") });
    const snapshot = V3_SYSTEM_TOOL.actions?.snapshot as CapabilityActionSpec;
    await expect(snapshot.run({ action: "snapshot", target: "windows" }, { scope: "read" })).rejects.toMatchObject({ code: "TARGET_UNAVAILABLE" });
  });

  it("registers all 9 legacy aliases uniquely with expected categories and schema", () => {
    const entries = registry.listActions();
    expect(entries).toHaveLength(10);
    const aliases = entries.flatMap((entry) => entry.spec.legacyAliases ?? []);
    expect(aliases).toHaveLength(9);
    expect(new Set(aliases).size).toBe(9);
    for (const [id, legacy, toolName] of ALIASES) {
      const entry = registry.findByLegacyAlias(legacy);
      expect(entry?.spec.id, legacy).toBe(id);
      expect(entry?.tool.name, legacy).toBe(toolName);
      expect(registry.findById(id)?.spec.legacyAliases, id).toContain(legacy);
    }
    expect(V3_SYSTEM_TOOL.name).toBe("mso_system");
    expect(V3_SYSTEM_TOOL.category).toBe("system");
    expect(V3_APPS_TOOL.category).toBe("apps");
    expect(V3_BROWSER_TOOL.category).toBe("browser");
    const words = V3_SYSTEM_TOOL.description.trim().split(/\s+/);
    expect(words.length).toBeGreaterThanOrEqual(45);
    expect(words.length).toBeLessThanOrEqual(65);
    for (const tool of [V3_SYSTEM_TOOL, V3_APPS_TOOL, V3_BROWSER_TOOL]) {
      expect(tool.description).not.toContain("\u2014");
      for (const spec of Object.values(tool.actions ?? {})) expect(spec.description).not.toContain("\u2014");
    }
  });
});
