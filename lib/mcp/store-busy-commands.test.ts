import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = await fs.mkdtemp(path.join(os.tmpdir(), "mso-busy-command-"));
vi.stubEnv("OS_AGENT_SESSIONS_DIR", path.join(root, "sessions"));
const { runCommand } = vi.hoisted(() => ({ runCommand: vi.fn(async () => ({ code: 0, stdout: "ok", stderr: "" })) }));
vi.mock("@/lib/host/exec-api", async (original) => ({ ...(await original() as object), runCommand }));
vi.mock("@/lib/host/audit-api", () => ({ audit: vi.fn(async () => undefined) }));

const { createAgentSession } = await import("@/lib/agent/session-store");
const { artifactPaths } = await import("@/lib/agent/artifact-paths");
const { prepareSessionArtifacts } = await import("@/lib/agent/artifact-session");
const { dispatch } = await import("./dispatch");
const { SecurityStoreBusyError } = await import("@/lib/security-store-busy");
const { storeBusyResponse } = await import("./store-busy-response");
const principal = "mcp-client:busy-test";
const session = await createAgentSession(principal, "mcp");
const lock = `${artifactPaths(session).lock}.lock`;
await prepareSessionArtifacts(session);

const call = (name: string, args: Record<string, unknown>) =>
  dispatch({ id: 1, method: "tools/call", params: { name, arguments: args } }, "exec", "mcp:test", { principal, sessionId: session.id }) as Promise<{ result: { isError?: boolean; content: { text: string }[]; _meta?: Record<string, unknown> } }>;

beforeEach(() => { runCommand.mockClear(); vi.spyOn(console, "warn").mockImplementation(() => undefined); });
afterAll(async () => { vi.unstubAllEnvs(); await fs.rm(root, { recursive: true, force: true }); });

describe("a busy session artifact lock", () => {
  it("refuses a command and workflow_start before they begin, while reads still answer", async () => {
    await fs.writeFile(lock, `${process.pid}:other`, { mode: 0o600 });
    try {
      const [exec, start, read] = await Promise.all([
        call("mso_terminal", { action: "execute", command: "uptime" }),
        call("mso_workflow", { action: "start", intent: "check the host" }),
        call("mso_session", { action: "current" }),
      ]);
      for (const refused of [exec, start]) {
        expect(refused.result.isError).toBe(true);
        expect(refused.result._meta?.["mso/error"]).toMatchObject({ code: "security_store_busy", category: "session_artifacts", outcome: "not_started", retryable: true });
        expect(refused.result.content[0]!.text).toContain("did not start");
        expect(JSON.stringify(refused)).not.toContain(root);
      }
      expect(read.result.isError).toBeUndefined();
      expect(runCommand).not.toHaveBeenCalled();
      expect(await fs.readFile(lock, "utf8")).toBe(`${process.pid}:other`);
    } finally { await fs.unlink(lock); }
    expect((await call("mso_terminal", { action: "execute", command: "uptime" })).result.isError).toBeUndefined();
    expect(runCommand).toHaveBeenCalledOnce();
  });

  it("answers a busy session lookup with a retryable JSON-RPC error", async () => {
    const error = new SecurityStoreBusyError("active_owner");
    error.preflight = "mcp_session";
    const response = storeBusyResponse(error, 7, {});
    expect([response.status, response.headers.get("retry-after")]).toEqual([503, "2"]);
    expect(await response.json()).toMatchObject({ id: 7, error: { data: { outcome: "not_started", category: "mcp_session", correlationId: error.correlationId } } });
    expect(() => storeBusyResponse(new Error("other"), 7, {})).toThrow("other");
  });
});
