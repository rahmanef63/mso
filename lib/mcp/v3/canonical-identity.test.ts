import { execFileSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Scope } from "@/lib/capabilities/scope";

const audited: Array<{ action: string; target?: string; ok: boolean }> = [];
const events: Array<{ kind: string; tool?: string; state?: string }> = [];
vi.mock("@/lib/host/audit-api", async (orig) => ({
  ...((await orig()) as object),
  audit: vi.fn(async (entry: (typeof audited)[number]) => { audited.push(entry); }),
}));
vi.mock("@/lib/agent/session-store", async (orig) => ({
  ...((await orig()) as object),
  maybeAutoTitleAgentSession: vi.fn(async () => {}),
  appendAgentSessionEvent: vi.fn(async (_p: string, _s: string, event: (typeof events)[number]) => { events.push(event); }),
}));
// No stored session exists here; without this every command fails before its shell starts.
vi.mock("@/lib/agent/artifact-session", async (orig) => ({ ...((await orig()) as object), sessionArtifactEnvironment: vi.fn(async () => ({})) }));

const { executeCapabilityCall } = await import("@/lib/capabilities/execute");
const { workflowActor } = await import("@/lib/capabilities/actors");
const { startWorkflow, activeWorkflowForActor, resetWorkflowStoreCache } = await import("@/lib/workflow");
const { V3_TOOLS_BY_NAME } = await import("./catalog");

const actor = "mcp:v3-identity";
const owner = { principal: "identity-client", sessionId: "session-identity" };
const call = (tool: string, args: Record<string, unknown>, scope: Scope = "exec", who = actor) =>
  executeCapabilityCall({ tool: V3_TOOLS_BY_NAME.get(tool)!, args, scope, actor: who, context: owner });
let base: string, project: string, workspace: string;
const start = async (isolated: boolean) => (await startWorkflow({
  actor: workflowActor(actor, owner), scope: "exec", intent: "Fix the fixture source", project,
  orchestration: {
    risk: "medium", complexity: "light", contention: "none", memoryRelevance: "high",
    isolation: isolated ? "isolated-worktree" : "direct", verification: "affected", reasons: [], sharedResourceWarnings: [],
    changedPaths: [], affectedPaths: [], reservedResources: [], overlappingPaths: [], overlappingResources: [],
    activeProjectWorkflows: 0, conflictingWorkflowCount: 0, memoryHits: 0, contextEstimateTokens: 0,
    cleanupState: "pending", createdAt: new Date().toISOString(), ...(isolated ? { workspacePath: workspace } : {}),
  },
})).workflow.id;
const steps = async (id: string) => (await activeWorkflowForActor(workflowActor(actor, owner), id))!.steps;

describe("a V3 action keeps the identity of the capability it delegates to", () => {
  beforeEach(async () => {
    audited.length = 0; events.length = 0;
    base = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "mso-v3-identity-")));
    project = path.join(base, "projects", "demo"); workspace = path.join(base, "cache", "task");
    await fs.mkdir(project, { recursive: true }); await fs.mkdir(workspace, { recursive: true });
    await fs.writeFile(path.join(project, "package.json"), JSON.stringify({ name: "demo" }));
    execFileSync("git", ["init", "-q", project]);
    vi.stubEnv("OS_FS_READ_ROOTS", base); vi.stubEnv("OS_FS_WRITE_ROOTS", base);
    vi.stubEnv("OS_PROJECT_ROOTS", path.join(base, "projects"));
    vi.stubEnv("OS_SKILL_MEMORY_STORE", path.join(base, "workflow.json"));
    vi.stubEnv("OS_MCP_ACTIVITY_LOG", "");
    resetWorkflowStoreCache();
  });
  afterEach(async () => {
    resetWorkflowStoreCache(); vi.unstubAllEnvs();
    await fs.rm(base, { recursive: true, force: true });
  });

  it.each(["cancel", "finish"])("can %s an isolated workflow whose worktree is gone", async (action) => {
    const id = await start(true);
    await fs.rm(workspace, { recursive: true });
    const result = await call("mso_workflow", {
      action, workflow_id: id, ...(action === "finish" ? { summary: "Stopped early", success: false } : {}),
    });
    expect(result).toMatchObject({ kind: "success" });
    expect(await activeWorkflowForActor(workflowActor(actor, owner), id)).toBeNull();
    expect(events.at(-1)).toMatchObject({ kind: "workflow", tool: `workflow_${action}`, state: "completed" });
  });

  it("stores only the program shape of a shell command and records its failure", async () => {
    const id = await start(false);
    const result = await call("mso_terminal", { action: "execute", command: "false --user admin:hunter2", cwd: project, workflow_id: id });
    expect(result).toMatchObject({ kind: "success", result: { data: { code: 1 } } });
    const recorded = await steps(id);
    expect(JSON.stringify(recorded)).not.toContain("hunter2");
    expect(recorded).toMatchObject([{ tool: "exec_run", target: "false", state: "failed", args: { cwd: expect.any(String) } }]);
  });

  it("does not record status polling as workflow work", async () => {
    const id = await start(false);
    expect(await call("mso_workflow", { action: "status", workflow_id: id }, "read")).toMatchObject({ kind: "success" });
    expect(await steps(id)).toEqual([]);
  });

  it("audits the real target when a mutation used an argument alias", async () => {
    const from = path.join(project, "package.json"), to = path.join(project, "moved.json");
    expect(await call("mso_terminal", { action: "move", source: from, destination: to })).toMatchObject({ kind: "success" });
    expect(audited).toMatchObject([{ action: "fs.move", target: from, ok: true }]);
  });

  it("gives PTY polling its own budget instead of the open budget", async () => {
    const poll = () => call("mso_terminal", { action: "pty.list" }, "exec", "mcp:v3-pty-budget");
    for (let i = 0; i < 25; i += 1) expect(await poll()).toMatchObject({ kind: "success" });
    const bases = [];
    for (let i = 0; i < 40; i += 1) bases.push(await poll());
    expect(bases.at(-1)).toMatchObject({ kind: "error", message: expect.stringContaining("rate limited") });
  });

  it("attributes resource usage to the feature behind the action", async () => {
    const begin = vi.spyOn(await import("@/lib/resources/ledger"), "beginSliceCall");
    await call("mso_infra", { action: "providers" }, "read");
    expect(begin).toHaveBeenLastCalledWith("infra");
  });

  it("stops a command at the shorter timeout the caller asked for", async () => {
    const started = Date.now();
    const result = await call("mso_terminal", { action: "execute", command: "sleep 6", cwd: project, timeout_ms: 300 });
    expect(result).toMatchObject({ kind: "success", result: { data: { stderr: expect.stringContaining("timed out") } } });
    expect(Date.now() - started).toBeLessThan(4_000);
  });

  it("never lets a __proto__ key supply an argument", async () => {
    const args = JSON.parse('{"action":"mkdir","path":"x","__proto__":{"to":"inherited"}}') as Record<string, unknown>;
    const mapped = V3_TOOLS_BY_NAME.get("mso_terminal")!.actions!.mkdir!.canonicalArgs!(args);
    expect(mapped.to).toBeUndefined();
    expect(Object.getPrototypeOf(mapped)).toBe(Object.prototype);
  });
});
