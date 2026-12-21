type ExecApiModule = typeof import("@/lib/host/exec-api");
type AuditApiModule = typeof import("@/lib/host/audit-api");
import { beforeEach, describe, expect, it, vi } from "vitest";

const audited: { action: string; target?: string; ok?: boolean; detail?: string }[] = [];
vi.mock("@/lib/host/audit-api", async (orig) => {
  const real = await orig<AuditApiModule>();
  return { ...real, audit: (e: { action: string }) => { audited.push(e); return Promise.resolve(); } };
});

vi.mock("@/lib/host/exec-api", async (orig) => {
  const real = await orig<ExecApiModule>();
  return { ...real, runCommand: vi.fn(real.runCommand) };
});
const { runCommand } = await import("@/lib/host/exec-api");
const { dispatch } = await import("../dispatch");
const exec = (command: string) => dispatch(
  { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "mso_terminal", arguments: { action: "execute", command } } },
  "exec", "mcp:v3-audit",
);

describe("V3 actions keep the legacy audit outcome", () => {
  beforeEach(() => { audited.length = 0; });

  it("records a successful command with its exit code", async () => {
    await exec("echo hi");
    expect(audited[0]).toMatchObject({ action: "exec.run", target: "echo hi", ok: true, detail: "exit 0" });
  });

  it("records a non-zero exit as a failure with the code", async () => {
    await exec("exit 3");
    expect(audited[0]).toMatchObject({ action: "exec.run", ok: false, detail: "exit 3" });
  });

  it("records a refused command as exec.blocked", async () => {
    vi.mocked(runCommand).mockResolvedValueOnce({ stdout: "", stderr: "refused: fixture", code: 126 });
    await exec("echo refused-fixture");
    expect(audited[0]).toMatchObject({ action: "exec.blocked", ok: false });
  });
});
