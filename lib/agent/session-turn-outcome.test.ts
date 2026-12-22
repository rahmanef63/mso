import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { CapabilityRuntime } from "@/lib/capabilities/runtime";

const root = mkdtempSync(path.join(os.tmpdir(), "mso-session-turn-test-"));
process.env.OS_AGENT_SESSIONS_DIR = path.join(root, "sessions");

const mockHandoff = vi.hoisted(() => vi.fn());
vi.mock("@/lib/a2a/local-session", () => ({
  handoffOwnerLocalSession: mockHandoff,
}));

const { createAgentSession, getAgentSession, updateAgentSessionHistory } = await import("./session-store");
const { clearAllSessionTurnLeasesForTest, runDurableSessionTurn } = await import("./session-turn");

afterAll(() => rmSync(root, { recursive: true, force: true }));

beforeEach(() => {
  clearAllSessionTurnLeasesForTest();
  mockHandoff.mockReset();
});

const capabilities: CapabilityRuntime = {
  list: () => [],
  invoke: vi.fn(async () => ({ content: [] })),
};

describe("durable session turn outcome", () => {
  it("fails the turn when the executor returns a failed task", async () => {
    const session = await createAgentSession("principal:alice", "cli", { title: "failed-task" });
    mockHandoff.mockResolvedValueOnce({ session, task: { status: { state: "TASK_STATE_FAILED", message: { parts: [{ text: "provider down" }] } } } });
    await expect(runDurableSessionTurn({ principal: "principal:alice", sessionRef: session.id, objective: "deploy", capabilities }))
      .rejects.toThrow(/TASK_STATE_FAILED.*provider down/);
    const after = await getAgentSession("principal:alice", session.id);
    expect(after?.history).toEqual([]);
    expect(after?.events.at(-1)).toMatchObject({ tool: "agent_turn", state: "failed" });
    // The lease is released, so a retry is possible.
    mockHandoff.mockResolvedValueOnce({ session, task: { status: { state: "TASK_STATE_COMPLETED" }, output: "ok" } });
    expect((await runDurableSessionTurn({ principal: "principal:alice", sessionRef: session.id, objective: "deploy", capabilities })).text).toBe("ok");
  });

  it("keeps a turn that another client saved while this one finished", async () => {
    const session = await createAgentSession("principal:alice", "cli", { title: "append-race" });
    const task = { status: { state: "TASK_STATE_COMPLETED" }, output: "ok" };
    mockHandoff.mockResolvedValueOnce({ session, task });
    const cliRow = { role: "user", text: "typed in the terminal" };
    await Promise.all([
      runDurableSessionTurn({ principal: "principal:alice", sessionRef: session.id, objective: "bg", capabilities }),
      updateAgentSessionHistory("principal:alice", session.id, [cliRow]),
    ]);
    expect((await getAgentSession("principal:alice", session.id))?.history).toContainEqual(cliRow);
  });
});
