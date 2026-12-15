import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CapabilityActionSpec } from "@/lib/capabilities/v3-types";
import type { Scope } from "@/lib/capabilities/scope";

vi.mock("@/lib/host/audit-api", async (orig) => ({
  ...((await orig()) as object),
  audit: vi.fn(async () => {}),
}));
vi.mock("@/lib/agent/session-store", async (orig) => ({
  ...((await orig()) as object),
  maybeAutoTitleAgentSession: vi.fn(async () => {}),
  appendAgentSessionEvent: vi.fn(async () => {}),
}));

const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { createCapabilityRegistry } = await import("@/lib/capabilities/registry");
const { V3_TERMINAL_TOOL, V3_TERMINAL_TOOLS } = await import("./tools-v3-terminal");
const { assertTargetAndPrivilege, detectRuntimeTarget } = await import("./terminal-exec");

const registry = createCapabilityRegistry([V3_TERMINAL_TOOL]);
const context = { principal: "test-client", sessionId: "session-terminal" };
const call = (args: Record<string, unknown>, scope: Scope) =>
  executeCapabilityCall({ tool: V3_TERMINAL_TOOL, args, scope, actor: "mcp:terminal-test", context });
const execAction = V3_TERMINAL_TOOL.actions?.execute as CapabilityActionSpec;

describe("mso_terminal V3 consolidation", () => {
  let base: string;
  let filePath: string;

  beforeEach(async () => {
    base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-terminal-test-")));
    filePath = path.join(base, "sample.txt");
    await fs.writeFile(filePath, "alpha needle omega\n", "utf8");
    vi.stubEnv("OS_FS_READ_ROOTS", base);
    vi.stubEnv("OS_FS_WRITE_ROOTS", base);
    vi.stubEnv("OS_MCP_ACTIVITY_LOG", "");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    await fs.rm(base, { recursive: true, force: true });
  });

  it("1. read token succeeds on read, list and stat but is denied write, execute and pty.open", async () => {
    expect(await call({ action: "list", path: base }, "read")).toMatchObject({ kind: "success", result: { ok: true, action: "list" } });
    expect(await call({ action: "read", path: filePath }, "read")).toMatchObject({
      kind: "success",
      result: { ok: true, data: { content: "alpha needle omega\n" } },
    });
    expect(await call({ action: "stat", path: filePath }, "read")).toMatchObject({ kind: "success", result: { ok: true } });

    const deniedWrite = await call({ action: "write", path: path.join(base, "x.txt"), content: "no" }, "read");
    expect(deniedWrite).toMatchObject({ kind: "error", message: expect.stringContaining('mso_terminal.write needs "write"') });
    const deniedExec = await call({ action: "execute", command: "echo hi" }, "read");
    expect(deniedExec).toMatchObject({ kind: "error", message: expect.stringContaining('mso_terminal.execute needs "exec"') });
    const deniedPty = await call({ action: "pty.open" }, "read");
    expect(deniedPty).toMatchObject({ kind: "error", message: expect.stringContaining('mso_terminal.pty.open needs "exec"') });
    await expect(fs.access(path.join(base, "x.txt"))).rejects.toThrow();
  });

  it("2. write token succeeds on mkdir, write, copy alias and grep query mapping but is denied execute", async () => {
    const dir = path.join(base, "created");
    const target = path.join(dir, "note.txt");
    expect(await call({ action: "mkdir", path: dir }, "write")).toMatchObject({ kind: "success" });
    expect(await call({ action: "write", path: target, content: "one\n" }, "write")).toMatchObject({ kind: "success" });
    expect(await fs.readFile(target, "utf8")).toBe("one\n");

    const copied = path.join(dir, "copy.txt");
    expect(await call({ action: "copy", source: target, destination: copied }, "write")).toMatchObject({ kind: "success" });
    expect(await fs.readFile(copied, "utf8")).toBe("one\n");

    const denied = await call({ action: "execute", command: "echo hi" }, "write");
    expect(denied).toMatchObject({ kind: "error", message: expect.stringContaining('mso_terminal.execute needs "exec"') });

    const grep = await call({ action: "grep", path: base, query: "needle" }, "read");
    expect(grep).toMatchObject({ kind: "success" });
    const data = (grep as { result: { data: { matches: Array<{ path: string; line: number }> } } }).result.data;
    expect(data.matches.some((match) => match.path === filePath && match.line === 1)).toBe(true);
  });

  it("3. execute rejects privilege admin with PERMISSION_DENIED even with exec scope", async () => {
    const res = await call({ action: "execute", command: "echo hi", privilege: "admin" }, "exec");
    expect(res).toMatchObject({ kind: "error", message: expect.stringContaining("Administrative privilege requires explicit server-side authorization") });
    await expect(execAction.run({ action: "execute", command: "echo hi", privilege: "admin" }, { scope: "exec" }))
      .rejects.toMatchObject({ code: "PERMISSION_DENIED" });
    await expect(execAction.run({ action: "execute", command: "echo hi", privilege: "root" }, { scope: "exec" }))
      .rejects.toMatchObject({ code: "INVALID_ARGUMENT" });
  });

  it("4. execute rejects mismatched target with TARGET_UNAVAILABLE and accepts local target", async () => {
    expect(["wsl", "linux", "darwin", "win32"]).toContain(detectRuntimeTarget());
    const res = await call({ action: "execute", command: "echo hi", target: "windows" }, "exec");
    expect(res).toMatchObject({ kind: "error", message: expect.stringContaining("TARGET_UNAVAILABLE") });
    await expect(execAction.run({ action: "execute", command: "echo hi", target: "vps" }, { scope: "exec" }))
      .rejects.toMatchObject({ code: "TARGET_UNAVAILABLE" });
    expect(() => assertTargetAndPrivilege({ target: "local", privilege: "user" })).not.toThrow();
    expect(() => assertTargetAndPrivilege({ target: detectRuntimeTarget() })).not.toThrow();
  });

  it("5. invalid, missing and prototype actions fail closed with protocol error -32602", async () => {
    const cases = [
      {},
      { action: "__proto__" },
      { action: "constructor" },
      { action: "toString" },
      { action: "nope" },
      { action: "grep", path: base },
      { action: "job.status" },
    ];
    for (const args of cases) {
      expect(await call(args, "exec"), JSON.stringify(args)).toMatchObject({ kind: "protocol_error", code: -32602 });
    }
  });

  it("6. registers all 20 legacy aliases, 24 actions and a concise em-dash-free description", () => {
    expect(V3_TERMINAL_TOOLS).toEqual([V3_TERMINAL_TOOL]);
    expect(V3_TERMINAL_TOOL.name).toBe("mso_terminal");
    expect(V3_TERMINAL_TOOL.category).toBe("terminal");
    expect(V3_TERMINAL_TOOL.description).not.toContain("\u2014");
    const words = V3_TERMINAL_TOOL.description.split(/\s+/).filter(Boolean).length;
    expect(words).toBeGreaterThanOrEqual(40);
    expect(words).toBeLessThanOrEqual(65);
    const aliases = [
      "fs_list", "fs_read", "fs_write", "fs_edit", "fs_delete", "fs_mkdir", "fs_copy", "fs_move",
      "fs_stat", "fs_glob", "fs_grep", "fs_search", "fs_upload_file", "fs_export_file", "fs_usage",
      "exec_run", "exec_job_start", "exec_job_status", "exec_job_cancel", "pty_session",
    ];
    for (const alias of aliases) {
      expect(registry.findByLegacyAlias(alias)?.tool.name, alias).toBe("mso_terminal");
    }
    expect(registry.listActions()).toHaveLength(24);
    expect(registry.findByLegacyAlias("pty_session")?.spec.id).toBe("terminal.pty.open");
    expect(registry.listActions().flatMap((entry) => entry.spec.legacyAliases ?? [])).toHaveLength(20);
  });
});
