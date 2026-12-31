import { audit } from "@/lib/host/audit-api";
import type { AgentSession } from "@/lib/agent/session-types";
import type { CapabilityRuntime } from "@/lib/capabilities/runtime";
import { getA2AInboundProfile } from "./credentials-inbound";
import { executeInboundA2ATask } from "./server-execution";
import {
  registerA2AActiveTask, releaseA2AActiveTask, updateA2ATask, getA2ATaskForPrincipal, type A2ATaskRecord,
} from "./tasks";
import {
  a2aStatusUpdate, publishA2AEvent, subscribeA2AEvent, reserveA2AStream, type A2AStreamSlot, type A2AStreamResponse,
} from "./server-events";
import { A2A_TERMINAL_STATES, a2aJson, a2aRpcOk, type A2ARpcId, type A2AAuthenticatedProfile } from "./server-protocol";

export function streamLimit() {
  return a2aJson({ error: "stream_limit" }, 429, { "retry-after": "60" });
}

async function cancelStartup(task: A2ATaskRecord) {
  try {
    const canceled = await updateA2ATask(task.id, task.principal, { state: "TASK_STATE_CANCELED" });
    publishA2AEvent(task.id, a2aStatusUpdate(canceled));
  } catch {
    void audit({ action: "a2a.inbound", actor: task.principal,
      target: task.id, ok: false, detail: "stream startup cleanup failed" });
  } finally {
    releaseA2AActiveTask(task.id);
  }
}

export function a2aSseResponse(
  id: A2ARpcId,
  task: A2ATaskRecord,
  profile: A2AAuthenticatedProfile,
  capabilities: CapabilityRuntime,
  prompt?: string,
  session?: AgentSession,
  requestSignal?: AbortSignal,
  reserved?: A2AStreamSlot,
): Response {
  const encoder = new TextEncoder();
  let closed = false;
  let unsubscribe: () => void = () => {};
  let close: () => void = () => {};
  const slot = reserved ?? reserveA2AStream(profile.id, requestSignal);
  if (!slot) return streamLimit();
  const { signal, release } = slot;
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const timer = setTimeout(()=>close(),5*60_000);
      timer.unref?.();
      close = () => {
        if (closed) return;
        closed = true;
        clearTimeout(timer);
        unsubscribe();
        release();
        signal.removeEventListener("abort",close);
        try { controller.close(); } catch { /* Disconnected client. */ }
      };
      signal.addEventListener("abort",close,{once:true});
      const emit = (result: A2AStreamResponse) => {
        if (closed) return;
        try {
          if (controller.desiredSize !== null && controller.desiredSize <= 0) { close(); return; }
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(a2aRpcOk(id, result))}\n\n`),
          );
        } catch { close(); }
        const status = (result.statusUpdate as {status?:{state?:string}} | undefined)?.status ?? (result.task as {status?:{state?:string}} | undefined)?.status;
        if (status && A2A_TERMINAL_STATES.has(String(status.state))) close();
      };
      const pending = prompt !== undefined ? new AbortController() : null;
      if (pending) registerA2AActiveTask(task.id, pending, profile.local ? undefined : profile.id);
      let ready = false;
      try {
        if (signal.aborted || (!profile.local && !await getA2AInboundProfile(profile.id))) return;
        if (closed || pending?.signal.aborted) return;
        unsubscribe = subscribeA2AEvent(task.id, emit);
        const current = await getA2ATaskForPrincipal(task.id, task.principal, 10);
        if (closed || !current || pending?.signal.aborted) return;
        emit({ task: current });
        if (closed) return;
        // The runner owns cancellation after this point. Disconnecting only detaches SSE.
        if (prompt !== undefined)
          void executeInboundA2ATask(task, profile, prompt, session, capabilities).finally(close);
        ready = true;
      } finally {
        if (!ready) {
          close();
          if (pending) await cancelStartup(task);
        }
      }
    },
    cancel() {
      close(); // Task intentionally continues independently of this stream.
    },
  }, {highWaterMark:16});
  return new Response(stream, {
    headers: {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-store, no-transform",
      "x-accel-buffering": "no",
      connection: "keep-alive",
    },
  });
}
