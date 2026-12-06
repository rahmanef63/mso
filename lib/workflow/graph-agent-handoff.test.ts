import { describe, expect, it, vi } from "vitest";
import { completeA2AHandoff, explicitAgentContext } from "./graph-agent-handoff";

const input = { target: "triage", objective: "Review", context: "Project summary" };
const task = (state: string, id = "task-1") => ({ id, status: { state } });

describe("completion-gated A2A handoff", () => {
  it("sends once and polls the same registered peer and task until completion", async () => {
    const done = task("TASK_STATE_COMPLETED");
    const call = vi.fn()
      .mockResolvedValueOnce({ agent: { id: "registered-peer" }, response: { task: task("TASK_STATE_SUBMITTED") } })
      .mockResolvedValueOnce(task("TASK_STATE_WORKING"))
      .mockResolvedValueOnce({ task: done });
    await expect(completeA2AHandoff(call, input, { pollMs: 1 })).resolves.toEqual({
      state: "completed", taskId: "task-1", result: { task: { message: { parts: [] }, artifacts: [] } },
    });
    expect(call.mock.calls).toEqual([
      ["a2a_handoff", { ...input, return_immediately: true }],
      ["a2a_task_get", { target: "registered-peer", task_id: "task-1", history_length: 1 }],
      ["a2a_task_get", { target: "registered-peer", task_id: "task-1", history_length: 1 }],
    ]);
  });

  it.each(["FAILED", "CANCELED", "INPUT_REQUIRED", "AUTH_REQUIRED", "REJECTED", "UNSPECIFIED"])(
    "fails closed on %s without dispatching again", async state => {
      const call = vi.fn().mockResolvedValue({ response: { task: task("TASK_STATE_" + state) } });
      await expect(completeA2AHandoff(call, input)).rejects.toThrow(state);
      expect(call).toHaveBeenCalledTimes(1);
    },
  );

  it("rejects a mismatched task ID and stops polling at its deadline", async () => {
    const call = vi.fn()
      .mockResolvedValueOnce({ response: { task: task("TASK_STATE_WORKING") } })
      .mockResolvedValueOnce(task("TASK_STATE_COMPLETED", "unrelated"));
    await expect(completeA2AHandoff(call, input, { pollMs: 1 })).rejects.toThrow("different task ID");
    call.mockReset().mockResolvedValueOnce({ response: { task: task("TASK_STATE_WORKING") } });
    await expect(completeA2AHandoff(call, input, { pollMs: 20, timeoutMs: 1 })).rejects.toThrow("Check the remote agent");
    expect(call).toHaveBeenCalledTimes(1);
  });

  it("accepts an immediate agent message and bounds multibyte handoff data", async () => {
    const message = { messageId: "result", role: "ROLE_AGENT", parts: [{ text: "done" }] };
    await expect(completeA2AHandoff(vi.fn().mockResolvedValue({ response: { message } }), input))
      .resolves.toEqual({ state: "completed", result: { message: { parts: [{ text: "done" }] } } });
    const context = explicitAgentContext("🚀".repeat(4096))!;
    expect(Buffer.byteLength(context)).toBeLessThanOrEqual(8192);
    expect(context).not.toContain("�");
  });
});
