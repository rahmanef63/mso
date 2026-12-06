import { setTimeout as sleep } from "node:timers/promises";
import { redactText } from "@/lib/security/redact-text";
import { graphObject } from "./graph-schema";

type ToolCall = (name: string, args: Record<string, unknown>) => Promise<unknown>;
const pendingStates = new Set(["SUBMITTED", "WORKING"]);

function responseObject(value: unknown): Record<string, unknown> {
  if (!graphObject(value)) throw new Error("A2A agent returned an invalid response");
  return value;
}

function taskFrom(value: Record<string, unknown>) {
  if (graphObject(value.task)) return value.task;
  if (graphObject(value.status)) return value;
  return null;
}

function agentResultParts(parts: unknown) {
  if (!Array.isArray(parts)) return [];
  return parts.slice(0, 40).filter(graphObject).map(part => ({
    ...(typeof part.text === "string" ? { text: part.text } : {}),
    ...(Object.hasOwn(part, "data") ? { data: part.data } : {}),
    ...(typeof part.url === "string" ? { url: part.url } : {}),
    ...(typeof part.mediaType === "string" ? { mediaType: part.mediaType } : {}),
  }));
}

export function agentTaskResult(task: Record<string, unknown>) {
  const status = graphObject(task.status) ? task.status : {};
  const message = graphObject(status.message) ? status.message : {};
  const artifacts = Array.isArray(task.artifacts) ? task.artifacts.slice(0, 40).filter(graphObject) : [];
  return {
    message: { parts: agentResultParts(message.parts) },
    artifacts: artifacts.map(artifact => ({
      ...(typeof artifact.name === "string" ? { name: artifact.name } : {}),
      parts: agentResultParts(artifact.parts),
    })),
  };
}

export function explicitAgentContext(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text?.trim()) return undefined;
  const safe = redactText(text, 8192);
  // Limit UTF-8 bytes without leaving a partial character.
  let end = safe.length;
  while (Buffer.byteLength(safe.slice(0, end)) > 8192) end -= Math.ceil((Buffer.byteLength(safe.slice(0, end)) - 8192) / 3);
  return safe.slice(0, end).replace(/[\uD800-\uDBFF]$/, "");
}

export async function completeA2AHandoff(
  call: ToolCall,
  input: { target: string; objective: string; context?: string; workflow_id?: string },
  options: { signal?: AbortSignal; timeoutMs?: number; pollMs?: number } = {},
) {
  const deadline = Date.now() + (options.timeoutMs ?? 120_000);
  options.signal?.throwIfAborted();
  const handoff = responseObject(await call("a2a_handoff", { ...input, return_immediately: true }));
  const initial = responseObject(handoff.response);
  const target = graphObject(handoff.agent) && typeof handoff.agent.id === "string" ? handoff.agent.id : input.target;
  let task = taskFrom(initial);
  if (!task) {
    const message = graphObject(initial.message) ? initial.message : initial;
    if (typeof message.messageId !== "string" || !Array.isArray(message.parts) || !["ROLE_AGENT", "agent"].includes(String(message.role))) {
      throw new Error("A2A agent returned neither a task nor an agent message");
    }
    return { state: "completed", result: { message: { parts: agentResultParts(message.parts) } } };
  }
  const id = typeof task.id === "string" ? task.id : "";
  if (!id.trim()) throw new Error("A2A task ID is missing");
  for (;;) {
    options.signal?.throwIfAborted();
    if (task.id !== id) throw new Error("A2A agent returned a different task ID");
    const state = graphObject(task.status) ? String(task.status.state).replace(/^TASK_STATE_/, "").replace(/-/g, "_").toUpperCase() : "";
    if (state === "COMPLETED") return { state: "completed", taskId: id, result: { task: agentTaskResult(task) } };
    if (!pendingStates.has(state)) throw new Error("A2A task " + id + " did not complete (" + (state || "unknown state") + ")");
    const delay = options.pollMs ?? 3000;
    if (Date.now() + delay >= deadline) throw new Error("A2A task " + id + " is still running. Check the remote agent before starting a new run.");
    await sleep(delay, undefined, { signal: options.signal });
    const current = responseObject(await call("a2a_task_get", { target, task_id: id, history_length: 1, ...(input.workflow_id ? { workflow_id: input.workflow_id } : {}) }));
    task = taskFrom(current);
    if (!task) throw new Error("A2A agent returned an invalid task status");
  }
}
