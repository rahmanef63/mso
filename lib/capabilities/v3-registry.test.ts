import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { CapabilityActionSpec, CapabilityRisk } from "./v3-types";
import type { Scope } from "./scope";
import type { CapabilityTool } from "./tool";

const state = vi.hoisted(() => ({
  audit: [] as Array<Record<string, unknown>>,
  activity: [] as Array<Record<string, unknown>>,
  isolation: [] as Array<{ readOnly?: boolean } | undefined>,
}));
vi.mock("@/lib/host/audit-api", () => ({
  audit: (entry: Record<string, unknown>) => { state.audit.push(entry); return Promise.resolve(); },
}));
vi.mock("@/lib/host/fs-api", () => ({
  withIsolatedFilesystem: async <T>(_root: string | undefined, fn: () => Promise<T>, options?: { readOnly?: boolean }) => {
    state.isolation.push(options); return fn();
  },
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

const { executeCapabilityCall } = await import("./execute");
const { defineV3Tool, createCapabilityRegistry } = await import("./registry");
const { resolveActionSpec, validateActionArgs } = await import("./action-validate");
const { v3Ok, v3Err, V3ActionError } = await import("./response");
const { capabilityRateLimited } = await import("./rate-limit");

let calls: string[] = [];
const action = (actionName: string, scope: Scope, risk: CapabilityRisk, extra: Partial<CapabilityActionSpec> = {}): CapabilityActionSpec => ({
  id: `demo.${actionName}`, action: actionName, description: `demo ${actionName}`, scope, risk, properties: {},
  run: async () => { calls.push(actionName); return { action: actionName }; }, ...extra,
});
const mixedTool = (name = "v3_demo"): CapabilityTool => defineV3Tool({
  name, title: "V3 demo", description: "mixed scope demo", category: "demo", properties: { target: { type: "string" } },
  actions: [
    action("read", "read", "read", { properties: { path: { type: "string" } }, legacyAliases: ["demo_read"] }),
    action("write", "write", "write", { properties: { path: { type: "string" }, mode: { type: "string", enum: ["a", "b"] } }, required: ["path"], allowedKeys: ["path", "mode"], audit: { action: "fs.write", targetArg: "path" } }),
    action("exec", "exec", "destructive", { properties: { command: { type: "string" } }, required: ["command"], audit: { action: "exec.run", targetArg: "command" } }),
  ],
});
const writeOf = (tool: CapabilityTool) => tool.actions?.write as CapabilityActionSpec;
beforeEach(() => { state.audit.length = 0; state.activity.length = 0; state.isolation.length = 0; calls = []; });

describe("V3 definition and registry", () => {
  it("rejects duplicate action names, capability ids and tool names", () => {
    expect(() => defineV3Tool({ name: "v3_dup_action", title: "d", description: "d", category: "c", properties: {}, actions: [action("read", "read", "read"), { ...action("read", "read", "read"), id: "other.id" }] })).toThrow(/duplicate action/);
    expect(() => defineV3Tool({ name: "v3_dup_id", title: "d", description: "d", category: "c", properties: {}, actions: [action("read", "read", "read"), { ...action("write", "write", "write"), id: "demo.read" }] })).toThrow(/duplicate capability id/);
    const first = mixedTool("v3_first");
    expect(() => createCapabilityRegistry([first, first])).toThrow(/duplicate tool name/);
    const second = defineV3Tool({ name: "v3_second", title: "d", description: "d", category: "c", properties: {}, actions: [{ ...action("other", "read", "read"), id: "demo.read" }] });
    expect(() => createCapabilityRegistry([first, second])).toThrow(/duplicate capability id/);
  });
  it("builds conservative scope, schema and annotations", () => {
    const tool = mixedTool();
    expect(tool.v3).toBe(true); expect(tool.scope).toBe("read");
    expect(tool.inputSchema.required).toEqual(["action"]);
    expect((tool.inputSchema.properties.action as { enum: string[] }).enum).toEqual(["read", "write", "exec"]);
    expect(tool.annotations?.readOnlyHint).toBeUndefined(); expect(tool.annotations?.destructiveHint).toBe(true);
    const readOnly = defineV3Tool({ name: "v3_ro", title: "ro", description: "read only", category: "c", properties: {}, actions: [action("list", "read", "read")] });
    expect(readOnly.scope).toBe("read"); expect(readOnly.annotations).toMatchObject({ readOnlyHint: true, idempotentHint: true });
  });
});

describe("action resolution and validation", () => {
  it("fails closed for prototype/unknown/missing actions and resolves defaults safely", () => {
    const tool = mixedTool();
    for (const bad of ["__proto__", "constructor", "toString", "hasOwnProperty", "nope"]) expect(resolveActionSpec(tool, { action: bad }), bad).toMatchObject({ ok: false, code: -32602, errorCode: "INVALID_ACTION" });
    expect(resolveActionSpec(tool, {})).toMatchObject({ ok: false, code: -32602, errorCode: "MISSING_ARGUMENT" });
    expect(resolveActionSpec(tool, { action: 42 })).toMatchObject({ ok: false, code: -32602, errorCode: "INVALID_ACTION" });
    const def = defineV3Tool({ name: "v3_default", title: "d", description: "d", category: "c", defaultAction: "read", properties: {}, actions: [action("read", "read", "read")] });
    expect(def.inputSchema.required).toEqual([]);
    expect(resolveActionSpec(def, {})).toMatchObject({ ok: true, actionName: "read" });
    expect(resolveActionSpec({ ...def, defaultAction: "constructor" } as CapabilityTool, {})).toMatchObject({ ok: false, errorCode: "MISSING_ARGUMENT" });
  });
  it("validates required, types, enums, ranges and unexpected keys", () => {
    const write = writeOf(mixedTool());
    expect(validateActionArgs(write, {})).toMatchObject({ ok: false, errorCode: "MISSING_ARGUMENT" });
    expect(validateActionArgs(write, { path: "" })).toMatchObject({ ok: false, errorCode: "INVALID_ARGUMENT" });
    expect(validateActionArgs(write, { path: "/x", mode: "z" })).toMatchObject({ ok: false, errorCode: "INVALID_ARGUMENT" });
    expect(validateActionArgs(write, { path: "/x", extra: 1 })).toMatchObject({ ok: false, errorCode: "INVALID_ARGUMENT" });
    expect(validateActionArgs(write, { path: "/x", mode: "a", workflow_id: "w" })).toEqual({ ok: true });
    const typed = action("typed", "write", "write", { required: ["name", "count", "flag", "tags", "obj"], properties: { name: { type: "string", minLength: 2, maxLength: 4 }, count: { type: "integer", minimum: 1, maximum: 3 }, ratio: { type: "number", minimum: 0, maximum: 1 }, flag: { type: "boolean" }, tags: { type: "array" }, obj: { type: "object" } } });
    const good = { name: "ab", count: 1, flag: true, tags: [], obj: {} };
    expect(validateActionArgs(typed, good)).toEqual({ ok: true });
    for (const bad of [{ ...good, name: "a" }, { ...good, name: "abcde" }, { ...good, count: 0 }, { ...good, count: 4 }, { ...good, count: 1.5 }, { ...good, ratio: "x" }, { ...good, ratio: 2 }, { ...good, flag: "yes" }, { ...good, tags: "no" }, { ...good, obj: [] }]) expect(validateActionArgs(typed, bad).ok, JSON.stringify(bad)).toBe(false);
  });
});

describe("execute per-action enforcement", () => {
  it("enforces read/write/exec scope per action and audits denials with the action target", async () => {
    const tool = mixedTool();
    const readResult = await executeCapabilityCall({ tool, args: { action: "read", path: "/safe" }, scope: "read", actor: "mcp:test" });
    expect(readResult).toMatchObject({ kind: "success", result: { action: "read" } });
    expect(state.isolation.at(-1)).toMatchObject({ readOnly: true }); expect(state.audit).toEqual([]);
    const deniedWrite = await executeCapabilityCall({ tool, args: { action: "write", path: "/tmp/x" }, scope: "read", actor: "mcp:test" });
    expect(deniedWrite.kind).toBe("error"); expect((deniedWrite as { message: string }).message).toContain('v3_demo.write needs "write"');
    expect(calls).toEqual(["read"]);
    expect(state.audit.at(-1)).toMatchObject({ action: "mcp.denied", target: "v3_demo.write", ok: false, actor: "mcp:test" });
    expect(state.activity.at(-1)).toMatchObject({ state: "denied", tool: "v3_demo" });
    const deniedExec = await executeCapabilityCall({ tool, args: { action: "exec", command: "id" }, scope: "write", actor: "mcp:test" });
    expect(deniedExec.kind).toBe("error"); expect(state.audit.at(-1)).toMatchObject({ action: "mcp.denied", target: "v3_demo.exec" });
    const writeResult = await executeCapabilityCall({ tool, args: { action: "write", path: "/tmp/x", mode: "a" }, scope: "write", actor: "mcp:test" });
    expect(writeResult.kind).toBe("success"); expect(state.isolation.at(-1)).toMatchObject({ readOnly: false });
  });

  it("fires per-action audit metadata on write/exec and stays silent on read actions", async () => {
    const tool = mixedTool();
    await executeCapabilityCall({ tool, args: { action: "read" }, scope: "read", actor: "mcp:audit" });
    expect(state.audit).toEqual([]);
    await executeCapabilityCall({ tool, args: { action: "write", path: "/tmp/a" }, scope: "write", actor: "mcp:audit" });
    expect(state.audit.at(-1)).toMatchObject({ action: "fs.write", actor: "mcp:audit", target: "/tmp/a", ok: true, meta: { via: "mcp", scope: "write" } });
    await executeCapabilityCall({ tool, args: { action: "exec", command: "echo hi" }, scope: "exec", actor: "mcp:audit" });
    expect(state.audit.at(-1)).toMatchObject({ action: "exec.run", actor: "mcp:audit", target: "echo hi", ok: true });
  });

  it("returns protocol errors for invalid args and records invalid_args activity", async () => {
    const tool = mixedTool();
    const cases = [{}, { action: "__proto__" }, { action: "write" }, { action: "write", path: 7 }, { action: "write", path: "/x", mode: "bad" }, { action: "write", path: "/x", extra: true }];
    for (const args of cases) expect(await executeCapabilityCall({ tool, args, scope: "exec", actor: "mcp:bad" }), JSON.stringify(args)).toMatchObject({ kind: "protocol_error", code: -32602 });
    expect(calls).toEqual([]);
    expect(state.activity).toHaveLength(cases.length);
    expect(state.activity.every((entry) => entry.state === "invalid_args")).toBe(true);
  });

  it("runs the default action and surfaces protocolError V3ActionError from handlers", async () => {
    const def = defineV3Tool({ name: "v3_default_run", title: "d", description: "d", category: "c", defaultAction: "read", properties: {}, actions: [action("read", "read", "read")] });
    expect(await executeCapabilityCall({ tool: def, args: {}, scope: "read", actor: "mcp:test" })).toMatchObject({ kind: "success", result: { action: "read" } });
    const throwing = defineV3Tool({ name: "v3_throw", title: "t", description: "d", category: "c", properties: {}, actions: [action("run", "read", "read", { run: async () => { throw new V3ActionError("NOT_FOUND", "missing thing", { protocolError: true }); } })] });
    expect(await executeCapabilityCall({ tool: throwing, args: { action: "run" }, scope: "read", actor: "mcp:test" })).toEqual({ kind: "protocol_error", code: -32602, message: "missing thing" });
  });

  it("keeps per-action rate limits in separate buckets", async () => {
    const keyBase = randomUUID();
    const tool = defineV3Tool({
      name: "v3_rate", title: "r", description: "d", category: "c", properties: {},
      actions: [
        action("read", "read", "read", { limit: { key: `${keyBase}.read`, max: 2, windowMs: 60_000 } }),
        action("write", "write", "write", { properties: { path: { type: "string" } }, required: ["path"], limit: { key: `${keyBase}.write`, max: 1, windowMs: 60_000 } }),
      ],
    });
    const actor = `mcp:${randomUUID()}`;
    for (let i = 0; i < 2; i += 1) expect((await executeCapabilityCall({ tool, args: { action: "read" }, scope: "read", actor })).kind).toBe("success");
    expect((await executeCapabilityCall({ tool, args: { action: "read" }, scope: "read", actor })).kind).toBe("error");
    expect((await executeCapabilityCall({ tool, args: { action: "write", path: "/tmp/x" }, scope: "write", actor })).kind).toBe("success");
    expect((await executeCapabilityCall({ tool, args: { action: "write", path: "/tmp/y" }, scope: "write", actor })).kind).toBe("error");
    const limitTool: CapabilityTool = { name: "rate_v3", description: "d", scope: "write", inputSchema: { type: "object", properties: {} }, run: async () => ({}) };
    const limitKey = randomUUID(), subject = randomUUID();
    const limitA = { key: `${limitKey}.a`, max: 1, windowMs: 60_000 }, limitB = { key: `${limitKey}.b`, max: 1, windowMs: 60_000 };
    expect(capabilityRateLimited(limitTool, { action: "a" }, subject, limitA, "a")).toBe(false);
    expect(capabilityRateLimited(limitTool, { action: "a" }, subject, limitA, "a")).toBe(true);
    expect(capabilityRateLimited(limitTool, { action: "b" }, subject, limitB, "b")).toBe(false);
  });
});

describe("registry lookup and deterministic search", () => {
  it("indexes tools, ids and legacy aliases and scores searches deterministically", () => {
    const terminal = defineV3Tool({
      name: "v3_terminal", title: "Terminal", description: "shell capabilities", category: "terminal", properties: {},
      actions: [
        action("read", "read", "read", { id: "terminal.read", description: "Read terminal output buffer", legacyAliases: ["term_read", "terminal_output"] }),
        action("write", "exec", "destructive", { id: "terminal.write", description: "Write stdin to a running terminal session", legacyAliases: ["term_write"] }),
      ],
    });
    const files = defineV3Tool({
      name: "v3_files", title: "Files", description: "file operations", category: "files", properties: {},
      actions: [action("list", "read", "read", { id: "files.list", description: "List files in a directory", legacyAliases: ["fs_list_v3"] })],
    });
    const registry = createCapabilityRegistry([terminal, files]);
    expect(registry.listTools().map((tool) => tool.name)).toEqual(["v3_terminal", "v3_files"]);
    expect(registry.listActions().map((entry) => entry.spec.id)).toEqual(["terminal.read", "terminal.write", "files.list"]);
    expect(registry.findByLegacyAlias("term_read")?.spec.id).toBe("terminal.read");
    expect(registry.findByLegacyAlias("__proto__")).toBeUndefined();
    expect(registry.findById("files.list")?.tool.name).toBe("v3_files");
    expect(registry.getTool("__proto__")).toBeUndefined();
    const firstSearch = registry.search("read terminal").map((entry) => entry.spec.id);
    expect(firstSearch[0]).toBe("terminal.read");
    expect(firstSearch).toEqual(registry.search("read terminal").map((entry) => entry.spec.id));
    expect(registry.search("files").map((entry) => entry.spec.id)).toEqual(["files.list"]);
    expect(registry.search("term_write").map((entry) => entry.spec.id)).toEqual(["terminal.write"]);
    expect(registry.search("does-not-exist")).toEqual([]);
    expect(registry.search("").map((entry) => entry.spec.id)).toEqual(["files.list", "terminal.read", "terminal.write"]);
  });
});

describe("V3 response helpers", () => {
  it("formats success and error envelopes and structured action errors", () => {
    expect(v3Ok("terminal.read", { text: "hi" }, { duration_ms: 12, truncated: true, extra: 1 })).toEqual({ ok: true, action: "terminal.read", data: { text: "hi" }, meta: { duration_ms: 12, truncated: true, extra: 1 } });
    expect(v3Ok("x", 1)).toEqual({ ok: true, action: "x", data: 1, meta: { duration_ms: 0, truncated: false } });
    expect(v3Err("NOT_FOUND", "nope", true, { id: "a" })).toEqual({ ok: false, error: { code: "NOT_FOUND", message: "nope", retryable: true, details: { id: "a" } } });
    const thrown = new V3ActionError("TIMEOUT", "slow", { retryable: true, details: { ms: 10 }, protocolError: true });
    expect(thrown).toBeInstanceOf(Error);
    expect(thrown).toMatchObject({ name: "V3ActionError", code: "TIMEOUT", retryable: true, details: { ms: 10 }, protocolError: true });
    expect(new V3ActionError("CONFLICT", "c", true).retryable).toBe(true);
  });
});
