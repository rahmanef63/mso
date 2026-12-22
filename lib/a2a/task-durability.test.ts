import { mkdtempSync, rmSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

const root = mkdtempSync(path.join(os.tmpdir(), "mso-a2a-durable-"));
process.env.OS_A2A_TASK_STORE = path.join(root, "tasks.json");
process.env.OS_AUDIT_LOG = path.join(root, "audit.log");
const runner = vi.hoisted(() => vi.fn());
vi.mock("./inbound-agent", () => ({ runInboundA2AAgent: runner }));
const store = await import("./task-store");
const { cancelA2AActiveTask } = await import("./task-runtime");
const { registerA2AActiveTask, releaseA2AActiveTask } = await import("./task-active");
const { executeInboundA2ATask } = await import("./server-execution");

const principal = "a2a:local:test";
const profile = { id: "local-loopback", label: "local", scope: "read" as const, createdAt: "local", updatedAt: "local", local: true };
const capabilities = { list: () => [], invoke: vi.fn(async () => ({ content: [] })) };
const create = (text = "task") => store.createA2ATask(principal, "read", {
  messageId: "m", role: "ROLE_USER", parts: [{ text, mediaType: "text/plain" }],
});
const run = (task: Awaited<ReturnType<typeof create>>) => executeInboundA2ATask(task, profile, "go", undefined, capabilities);

beforeEach(() => { runner.mockReset(); rmSync(store.A2A_TASK_STORE_PATH, { force: true }); });
afterAll(() => rmSync(root, { recursive: true, force: true }));

describe("A2A task store under load", () => {
  it("keeps accepting work after large results fill the store", async () => {
    const output = "x".repeat(64 * 1024);
    let last = await create();
    for (let n = 0; n < 30; n += 1) {
      last = await create();
      await store.updateA2ATask(last.id, principal, { state: "TASK_STATE_COMPLETED", output });
    }
    expect(statSync(store.A2A_TASK_STORE_PATH).size).toBeLessThanOrEqual(4 * 1024 * 1024);
    expect((await store.getA2ATaskForPrincipal(last.id, principal))?.status.state).toBe("TASK_STATE_COMPLETED");
  });

  it("never evicts a running task to make room for newer ones", async () => {
    const running = await create();
    registerA2AActiveTask(running.id, new AbortController());
    try {
      for (let n = 0; n < 205; n += 1) await create();
      await expect(store.updateA2ATask(running.id, principal, { state: "TASK_STATE_COMPLETED", output: "ok" }))
        .resolves.toMatchObject({ status: { state: "TASK_STATE_COMPLETED" } });
    } finally { releaseA2AActiveTask(running.id); }
  });
});

describe("A2A task execution settles", () => {
  // Detached runs have no awaiter: a rejection here terminates the whole server process.
  it("reports failure instead of rejecting when the result cannot be stored", async () => {
    const task = await create();
    runner.mockImplementationOnce(async () => {
      rmSync(store.A2A_TASK_STORE_PATH, { force: true });
      return { text: "done", rounds: 1, toolCalls: [] };
    });
    await expect(run(task)).resolves.toMatchObject({ id: task.id, status: { state: "TASK_STATE_FAILED" } });
  });

  it("does not run a task that was canceled before execution started", async () => {
    const task = await create();
    await cancelA2AActiveTask(task.id, principal);
    await expect(run(task)).resolves.toMatchObject({ status: { state: "TASK_STATE_CANCELED" } });
    expect(runner).not.toHaveBeenCalled();
  });

  it("keeps the first terminal state when cancel and completion race", async () => {
    const task = await create();
    await store.updateA2ATask(task.id, principal, { state: "TASK_STATE_COMPLETED", output: "result" });
    const late = await cancelA2AActiveTask(task.id, principal);
    expect(late.status.state).toBe("TASK_STATE_COMPLETED");
  });
});

describe("A2A history projection", () => {
  it("returns no history when the client asks for none", async () => {
    const task = await create();
    expect(store.taskPublicView(task, 0)).not.toHaveProperty("history");
    expect(store.taskPublicView(task, 1).history).toHaveLength(1);
  });
});
