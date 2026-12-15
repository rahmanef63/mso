import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Scope } from "@/lib/capabilities/scope";
import type { McpAgentContext } from "@/lib/mcp/dispatch";

const state = vi.hoisted(() => ({ audit: [] as Array<Record<string, unknown>>, capturedTools: [] as string[] }));

vi.mock("@/lib/host/audit-api", async (orig) => ({ ...(await orig<object>()), audit: (entry: Record<string, unknown>) => { state.audit.push(entry); return Promise.resolve(); } }));
vi.mock("@/lib/host/fs-api", async (orig) => ({ ...(await orig<object>()), withIsolatedFilesystem: async <T>(_root: string | undefined, fn: () => Promise<T>) => fn() }));
vi.mock("@/lib/agent/session-store", async (orig) => ({
  ...(await orig<object>()), maybeAutoTitleAgentSession: vi.fn(async () => undefined),
  appendAgentSessionEvent: vi.fn(async () => undefined), getAgentSession: vi.fn(async () => ({ id: "parent-session", cwd: "/tmp" })),
}));
vi.mock("@/lib/agent/local-agent-presence", () => ({ touchLocalAgentPresence: vi.fn(async () => undefined) }));
vi.mock("@/lib/workflow", async (orig) => ({
  ...(await orig<object>()), activeWorkflowForActor: vi.fn(async () => null),
  recordWorkflowStep: vi.fn(async () => undefined), replayHandlesFromResult: vi.fn(() => []),
}));
vi.mock("@/lib/tenancy/capability", () => ({ tenantCapabilityPlan: vi.fn(async () => null) }));
vi.mock("@/lib/capabilities/activity", () => ({ newActivityId: () => "act-test", activityTarget: () => undefined, recordCapabilityActivity: vi.fn(async () => undefined) }));
vi.mock("@/lib/ai/selected-model-stream", () => ({ prepareSelectedModel: vi.fn(async () => ({})) }));
vi.mock("@/lib/agent/bounded-runner", () => ({
  runBoundedAgent: vi.fn(async (input: { tools: (ctx: { scope: Scope; principal: string }) => Array<{ name: string }> }) => {
    state.capturedTools = input.tools({ scope: "exec", principal: "mcp-client:x" }).map((tool) => tool.name);
    return { status: "completed", text: "done", rounds: 1, toolCalls: [] };
  }),
}));

const { dispatch } = await import("@/lib/mcp/dispatch");
const { TOOLS } = await import("@/lib/mcp/tools");
const { V3_TOOLS, V3_REGISTRY } = await import("./catalog");
const { V3_TERMINAL_TOOL } = await import("./tools-v3-terminal");
const { runSessionSubagent } = await import("@/lib/agent/subagent-runner");

const rpc = (name: string, args: Record<string, unknown>, scope: Scope = "read", context?: McpAgentContext) =>
  dispatch({ id: 1, method: "tools/call", params: { name, arguments: args } }, scope, "mcp:qa", context);
const text = (response: Record<string, unknown>) =>
  ((response.result as { content?: Array<{ text?: string }> } | undefined)?.content?.[0]?.text) ?? "";
const isError = (response: Record<string, unknown>) =>
  (response.result as { isError?: boolean } | undefined)?.isError === true;

let base: string;
beforeEach(async () => {
  base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-v3-qa-")));
  await fs.mkdir(path.join(base, ".ssh"), { recursive: true });
  await fs.writeFile(path.join(base, ".ssh", "id_rsa"), "SECRET PRIVATE KEY\n");
  await fs.writeFile(path.join(base, ".env.local"), "OS_SESSION_SECRET=secret\n");
  await fs.writeFile(path.join(base, "hello.txt"), "hello world\n");
  await fs.writeFile(path.join(base, "other.txt"), "other\n");
  for (const [key, value] of [["OS_FS_READ_ROOTS", base], ["OS_FS_WRITE_ROOTS", base], ["OS_FS_ALLOW_SENSITIVE", ""], ["OS_MCP_ACTIVITY_LOG", ""], ["MSO_MCP_ALLOW_LEGACY_CALLS", ""], ["MSO_MCP_CATALOG_MODE", ""]]) vi.stubEnv(key, value);
});
afterEach(async () => { vi.unstubAllEnvs(); await fs.rm(base, { recursive: true, force: true }); });

describe("V3 capability coverage and least privilege", () => {
  it("maps every legacy tool to exactly one unique V3 action alias", () => {
    expect(TOOLS).toHaveLength(129);
    expect(new Set(TOOLS.map((tool) => tool.name)).size).toBe(129);
    for (const tool of TOOLS) {
      const entries = V3_REGISTRY.listActions().filter((entry) => (entry.spec.legacyAliases ?? []).includes(tool.name));
      expect(entries, tool.name).toHaveLength(1);
      expect(V3_REGISTRY.findByLegacyAlias(tool.name)?.spec.id, tool.name).toBe(entries[0].spec.id);
    }
    const aliases = V3_REGISTRY.listActions().flatMap((entry) => entry.spec.legacyAliases ?? []);
    expect(aliases).toHaveLength(129);
    expect(new Set(aliases).size).toBe(129);
  });

  it("shows a read token only read actions on mixed-scope tools and hides exec-only tools", async () => {
    const response = await dispatch({ id: 2, method: "tools/list" }, "read");
    const tools = (response.result as { tools: Array<{ name: string; inputSchema: { properties: { action?: { enum?: string[] } } } }> }).tools;
    const byName = new Map(tools.map((tool) => [tool.name, tool.inputSchema.properties.action?.enum ?? []]));
    for (const name of ["mso_terminal", "mso_project", "mso_session", "mso_agent", "mso_infra", "mso_integration", "mso_vault", "mso_organization", "mso_forge"]) expect(byName.has(name), name).toBe(true);
    expect(byName.has("mso_database")).toBe(false);
    expect(byName.has("mso_mcp")).toBe(false);
    for (const [name, actions] of byName) for (const action of actions) expect(V3_REGISTRY.getTool(name)?.actions?.[action]?.scope, `${name}.${action}`).toBe("read");
    expect(byName.get("mso_terminal")).toContain("read");
    expect(byName.get("mso_terminal")).not.toContain("write");
    expect(byName.get("mso_terminal")).not.toContain("execute");
  });

  it("denies every write and exec action for a read token without executing", async () => {
    const target = path.join(base, "forbidden.txt"), marker = path.join(base, "executed.txt");
    expect(isError(await rpc("mso_terminal", { action: "write", path: target, content: "no" }, "read"))).toBe(true);
    expect(isError(await rpc("mso_terminal", { action: "execute", command: `touch ${marker}` }, "read"))).toBe(true);
    await expect(fs.access(target)).rejects.toThrow();
    await expect(fs.access(marker)).rejects.toThrow();
    let checked = 0;
    for (const tool of V3_TOOLS) for (const spec of Object.values(tool.actions ?? {})) {
      if (spec.scope === "read") continue;
      checked += 1;
      expect(isError(await rpc(tool.name, { action: spec.action }, "read")), `${tool.name}.${spec.action}`).toBe(true);
    }
    expect(checked).toBeGreaterThan(60);
  });

  it("denies exec-only actions for a write token", async () => {
    const denied: Array<[string, string]> = [
      ["mso_terminal", "execute"], ["mso_terminal", "pty.open"], ["mso_database", "query"], ["mso_mcp", "call"],
      ["mso_browser", "power"], ["mso_agent", "subagent.run"], ["mso_a2a", "send"], ["mso_integration", "execute"], ["mso_forge", "promote"],
    ];
    for (const [tool, action] of denied) {
      const response = await rpc(tool, { action }, "write");
      expect(response.error, `${tool}.${action}`).toBeUndefined();
      expect(isError(response), `${tool}.${action}`).toBe(true);
      expect(text(response), `${tool}.${action}`).toContain('needs "exec"');
    }
  });
});

describe("V3 security refusals and boundaries", () => {
  it("refuses privilege admin and mismatched targets even at exec scope", async () => {
    const admin = await rpc("mso_terminal", { action: "execute", command: "id", privilege: "admin" }, "exec");
    expect(isError(admin)).toBe(true);
    expect(text(admin)).toContain("Administrative privilege requires explicit server-side authorization");
    await expect(V3_TERMINAL_TOOL.actions?.execute?.run({ action: "execute", command: "id", privilege: "admin" }, { scope: "exec" }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    const termTarget = await rpc("mso_terminal", { action: "execute", command: "id", target: "windows" }, "exec");
    expect(isError(termTarget)).toBe(true);
    expect(text(termTarget)).toContain("TARGET_UNAVAILABLE");
    const sysTarget = await rpc("mso_system", { action: "snapshot", target: "windows" }, "read");
    expect(isError(sysTarget)).toBe(true);
    expect(text(sysTarget)).toContain("TARGET_UNAVAILABLE");
  });

  it("rejects prototype-shaped actions with protocol error -32602", async () => {
    for (const tool of V3_TOOLS) for (const action of ["__proto__", "constructor", "toString"]) {
      expect((await rpc(tool.name, { action }, "exec")).error, `${tool.name}.${action}`).toMatchObject({ code: -32602 });
    }
  });

  it("denies reading ~/.ssh/id_rsa and .env.local through mso_terminal", async () => {
    for (const file of [path.join(base, ".ssh", "id_rsa"), path.join(base, ".env.local")]) {
      const response = await rpc("mso_terminal", { action: "read", path: file }, "read");
      const result = response.result as { isError?: boolean; content?: Array<{ text?: string }> } | undefined;
      expect(result?.isError, file).toBe(true);
      expect(result?.content?.[0]?.text, file).toMatch(/credential|sensitive|blocked/i);
      expect(JSON.stringify(result)).not.toContain("SECRET");
    }
  });

  it("enforces token allowedTools and argument constraints across V3 and legacy calls", async () => {
    const allowed = path.join(base, "hello.txt");
    const context: McpAgentContext = { principal: "mcp-client:svc", allowedTools: ["fs_read"], toolArgumentConstraints: { fs_read: { path: [allowed] } } };
    const ok = await rpc("fs_read", { path: allowed }, "read", context);
    expect(ok.error).toBeUndefined();
    expect(text(ok)).toContain("hello world");
    expect((await rpc("fs_read", { path: path.join(base, "other.txt") }, "read", context)).error).toMatchObject({ code: -32602 });
    expect((await rpc("mso_terminal", { action: "read", path: allowed }, "read", context)).error).toMatchObject({ code: -32602 });
    expect((await rpc("fs_read", { path: allowed }, "read", { allowedTools: ["mso_terminal"] })).error).toMatchObject({ code: -32602 });
    const constrained = await rpc("mso_terminal", { action: "write", path: allowed, content: "x" }, "write", {
      allowedTools: ["mso_terminal"], toolArgumentConstraints: { mso_terminal: { action: ["read"] } },
    });
    expect(constrained.error).toMatchObject({ code: -32602 });
  });

  it("blocks legacy call names when MSO_MCP_ALLOW_LEGACY_CALLS=0 while V3 names still work", async () => {
    vi.stubEnv("MSO_MCP_ALLOW_LEGACY_CALLS", "0");
    expect((await rpc("fs_read", { path: path.join(base, "hello.txt") }, "read")).error).toMatchObject({ code: -32602 });
    const v3 = await rpc("mso_terminal", { action: "read", path: path.join(base, "hello.txt") }, "read");
    expect(isError(v3)).toBe(false);
    expect(text(v3)).toContain("hello world");
  });

  it("restores 129/127 legacy discovery in legacy catalog mode", async () => {
    vi.stubEnv("MSO_MCP_CATALOG_MODE", "legacy");
    const full = await dispatch({ id: 3, method: "tools/list" }, "exec");
    const names = (full.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name).sort();
    expect(names).toEqual(TOOLS.map((tool) => tool.name).sort());
    const chatgpt = await dispatch({ id: 4, method: "tools/list" }, "exec", "mcp:qa", { toolProfile: "chatgpt" });
    expect((chatgpt.result as { tools: unknown[] }).tools).toHaveLength(127);
  });

  it("denies mso_agent, mso_session, mso_a2a and mso_memory inside subagents", async () => {
    const names = ["mso_agent", "mso_session", "mso_a2a", "mso_memory", "mso_terminal", "fs_read"];
    const descriptors = names.map((name) => ({ name, description: name, scope: "read" as const, inputSchema: { type: "object" as const, properties: {} } }));
    const capabilities = { list: () => descriptors, invoke: async () => ({ content: [] }) };
    await runSessionSubagent({ principal: "mcp-client:x", parentSessionId: "parent-session", objective: "audit", maxScope: "exec", capabilities, authority: { principal: "mcp-client:x", scope: "exec" } });
    expect(state.capturedTools).toContain("mso_terminal");
    expect(state.capturedTools).toContain("fs_read");
    for (const denied of ["mso_agent", "mso_session", "mso_a2a", "mso_memory"]) expect(state.capturedTools).not.toContain(denied);
  });

  it("has no em dashes in any V3 tool title, description or action description", () => {
    for (const tool of V3_TOOLS) {
      expect(tool.title ?? "", tool.name).not.toContain("\u2014");
      expect(tool.description, tool.name).not.toContain("\u2014");
      for (const spec of Object.values(tool.actions ?? {})) expect(spec.description, `${tool.name}.${spec.action}`).not.toContain("\u2014");
    }
  });
});
