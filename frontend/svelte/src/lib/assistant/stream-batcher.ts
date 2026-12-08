/**
 * Frame-throttled streaming delta batcher for Alfa Assistant.
 *
 * Coalesces rapid SSE text/reasoning chunks into at most one UI flush per animation
 * frame via `requestAnimationFrame`, with an immediate flush-on-end path and a safe
 * microtask fallback when `requestAnimationFrame` is unavailable (e.g. Node tests).
 */

import type { AssistantMessage } from "./assistant-types.ts";

export type StreamDelta = {
  readonly id: string;
  readonly text: string;
  readonly reasoning: string;
};

export function applyDeltaToMessage(msg: AssistantMessage, delta: StreamDelta): AssistantMessage {
  return {
    ...msg,
    ...(delta.text ? { text: msg.text + delta.text } : {}),
    ...(delta.reasoning ? { reasoning: (msg.reasoning ?? "") + delta.reasoning } : {}),
  };
}

export function replaceMessageById(
  messages: AssistantMessage[],
  id: string,
  fn: (msg: AssistantMessage) => AssistantMessage,
): AssistantMessage[] {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].id === id) {
      const next = messages.slice();
      next[i] = fn(messages[i]);
      return next;
    }
  }
  return messages;
}

export type FrameScheduler = {
  scheduleFrame?: (cb: () => void) => number;
  cancelFrame?: (handle: number) => void;
};

export function createStreamDeltaBatcher(
  onFlush: (delta: StreamDelta) => void,
  scheduler: FrameScheduler = {},
) {
  let pending: { id: string; text: string; reasoning: string } | null = null;
  let cancelScheduled: (() => void) | null = null;

  function scheduleFlush() {
    if (cancelScheduled) return;

    if (scheduler.scheduleFrame) {
      const handle = scheduler.scheduleFrame(runFlush);
      cancelScheduled = () => {
        scheduler.cancelFrame?.(handle);
      };
      return;
    }

    if (typeof requestAnimationFrame === "function") {
      const handle = requestAnimationFrame(runFlush);
      cancelScheduled = () => {
        if (typeof cancelAnimationFrame === "function") cancelAnimationFrame(handle);
      };
      return;
    }

    let cancelled = false;
    cancelScheduled = () => {
      cancelled = true;
    };
    queueMicrotask(() => {
      if (!cancelled) runFlush();
    });
  }

  function clearSchedule() {
    if (cancelScheduled) {
      const cancel = cancelScheduled;
      cancelScheduled = null;
      cancel();
    }
  }

  function takePending(): StreamDelta | null {
    clearSchedule();
    const current = pending;
    pending = null;
    if (!current || (!current.text && !current.reasoning)) return null;
    return current;
  }

  function runFlush() {
    cancelScheduled = null;
    const delta = takePending();
    if (delta) onFlush(delta);
  }

  return {
    push(id: string, delta: { text?: string; reasoning?: string }) {
      const text = delta.text ?? "";
      const reasoning = delta.reasoning ?? "";
      if (!text && !reasoning) return;
      if (pending && pending.id !== id) {
        const prev = takePending();
        if (prev) onFlush(prev);
      }
      if (!pending) pending = { id, text, reasoning };
      else {
        pending.text += text;
        pending.reasoning += reasoning;
      }
      scheduleFlush();
    },
    /** Pull pending buffered deltas synchronously without invoking `onFlush`. */
    take: takePending,
    /** Flush any pending buffered deltas immediately and cancel the queued frame. */
    flush() {
      const delta = takePending();
      if (delta) onFlush(delta);
    },
    /** Drop buffered deltas and cancel any pending frame (on abort, newChat, dispose). */
    cancel() {
      clearSchedule();
      pending = null;
    },
    hasPending: () => pending !== null,
  };
}
