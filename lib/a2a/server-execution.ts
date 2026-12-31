import { audit } from "@/lib/host/audit-api";
import type { AgentSession } from "@/lib/agent/session-types";
import type { CapabilityRuntime } from "@/lib/capabilities/runtime";
import type { CapabilityRunContext } from "@/lib/capabilities/tool";
import { scopeRank } from "@/lib/capabilities/scope";
import { getA2AInboundProfile } from "./credentials-inbound";
import type { A2AAuthenticatedProfile } from "./server-protocol";
import { runInboundA2AAgent } from "./inbound-agent";
import {
  registerA2AActiveTask,
  releaseA2AActiveTask,
  updateA2ATask,
  type A2ATaskRecord,
} from "./tasks";
import {
  a2aArtifactUpdate,
  a2aStatusUpdate,
  publishA2AEvent,
} from "./server-events";
import { A2A_TERMINAL_STATES } from "./server-protocol";

export interface A2AExecutionContext {
  authority?: CapabilityRunContext;
  workflowId?: string;
  workflowActor?: string;
  fixedWorkflow?: boolean;
}

export async function executeInboundA2ATask(
  task: A2ATaskRecord,
  profile: A2AAuthenticatedProfile,
  prompt: string,
  session: AgentSession | undefined,
  capabilities: CapabilityRuntime,
  executionContext?: A2AExecutionContext,
): Promise<A2ATaskRecord> {
  const principal = task.principal;
  const controller = new AbortController();
  registerA2AActiveTask(task.id, controller, profile.local ? undefined : profile.id);
  let pendingDelta = "";
  let sentArtifact = false;
  try {
    task = await updateA2ATask(task.id, principal, { state: "TASK_STATE_WORKING" });
    if (A2A_TERMINAL_STATES.has(task.status.state)) return task; // canceled first
    publishA2AEvent(task.id, a2aStatusUpdate(task));
    void audit({
      action: "a2a.inbound",
      actor: principal,
      target: task.id,
      detail: `start scope=${profile.scope}`,
      meta: { scope: profile.scope },
    });
    const result = await runInboundA2AAgent({
      prompt,
      scope: profile.scope,
      principal,
      taskId: task.id,
      session,
      signal: controller.signal,
      capabilities,
      executionContext,
      async liveScope() {
        if (profile.local) return profile.scope;
        const current = await getA2AInboundProfile(profile.id);
        if (!current) throw new Error("A2A authorization revoked");
        return scopeRank(current.scope) < scopeRank(profile.scope) ? current.scope : profile.scope;
      },
      onDelta(chunk) {
        if (controller.signal.aborted) return;
        if (pendingDelta) {
          publishA2AEvent(
            task.id,
            a2aArtifactUpdate(task, pendingDelta, sentArtifact, false),
          );
          sentArtifact = true;
        }
        pendingDelta = chunk;
      },
    });
    if (pendingDelta) {
      publishA2AEvent(
        task.id,
        a2aArtifactUpdate(task, pendingDelta, sentArtifact, true),
      );
    }
    task = await updateA2ATask(task.id, principal, { state: "TASK_STATE_COMPLETED", output: result.text });
    publishA2AEvent(task.id, a2aStatusUpdate(task));
    void audit({
      action: "a2a.inbound",
      actor: principal,
      target: task.id,
      detail: `completed rounds=${result.rounds} tools=${result.toolCalls.length}`,
      meta: {
        scope: profile.scope,
        rounds: result.rounds,
        toolCalls: result.toolCalls.length,
      },
    });
    return task;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const canceled = controller.signal.aborted || /cancel/i.test(message);
    const state = canceled ? "TASK_STATE_CANCELED" : "TASK_STATE_FAILED";
    // Callers may run this detached. If the store itself failed, report the outcome
    // from memory: an unhandled rejection would end the server process.
    task = await updateA2ATask(task.id, principal, { state, error: message }).catch(() => ({
      ...task,
      status: { state, timestamp: new Date().toISOString() },
      error: message.slice(0, 500),
    }) satisfies A2ATaskRecord);
    publishA2AEvent(task.id, a2aStatusUpdate(task));
    void audit({
      action: "a2a.inbound",
      actor: principal,
      target: task.id,
      ok: false,
      detail: message.slice(0, 220),
      meta: { scope: profile.scope },
    });
    return task;
  } finally {
    releaseA2AActiveTask(task.id);
  }
}
