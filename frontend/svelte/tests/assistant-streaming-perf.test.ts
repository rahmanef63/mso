import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createAssistantController, type AssistantState } from "../src/lib/assistant/assistant-controller.ts";
import { createStreamDeltaBatcher, type StreamDelta } from "../src/lib/assistant/stream-batcher.ts";

const enc = new TextEncoder();

function createManualFrames() {
  let seq = 0;
  const queued = new Map<number, () => void>();
  return {
    scheduleFrame(cb: () => void) {
      const id = ++seq;
      queued.set(id, cb);
      return id;
    },
    cancelFrame(id: number) {
      queued.delete(id);
    },
    pendingCount: () => queued.size,
    flushNext() {
      const first = queued.entries().next();
      if (first.done) return false;
      const [id, cb] = first.value;
      queued.delete(id);
      cb();
      return true;
    },
  };
}

test("createStreamDeltaBatcher coalesces multiple chunks into one animation frame and flushes cleanly", () => {
  const frames = createManualFrames();
  const flushed: StreamDelta[] = [];
  const batcher = createStreamDeltaBatcher((d) => flushed.push(d), frames);

  batcher.push("m1", { text: "Hel" });
  batcher.push("m1", { text: "lo " });
  batcher.push("m1", { text: "world" });
  batcher.push("m1", { reasoning: "step1 " });
  batcher.push("m1", { reasoning: "step2" });

  assert.equal(frames.pendingCount(), 1, "burst deltas must schedule only one frame");
  assert.equal(flushed.length, 0, "no flush before animation frame runs");

  frames.flushNext();
  assert.deepEqual(flushed, [{ id: "m1", text: "Hello world", reasoning: "step1 step2" }]);
  assert.equal(frames.pendingCount(), 0);

  // Explicit flush cancels scheduled frame and emits immediately.
  batcher.push("m1", { text: "!" });
  assert.equal(frames.pendingCount(), 1);
  batcher.flush();
  assert.equal(frames.pendingCount(), 0);
  assert.equal(flushed.length, 2);
  assert.equal(flushed[1].text, "!");

  // Cancel drops buffered deltas and cancels scheduled frame.
  batcher.push("m1", { text: "discarded" });
  batcher.cancel();
  assert.equal(frames.pendingCount(), 0);
  assert.equal(batcher.hasPending(), false);
});

test("createStreamDeltaBatcher falls back safely via microtask when requestAnimationFrame is unavailable", async () => {
  const flushed: StreamDelta[] = [];
  const batcher = createStreamDeltaBatcher((d) => flushed.push(d));
  batcher.push("m1", { text: "a" });
  batcher.push("m1", { text: "b" });
  batcher.push("m1", { text: "c" });
  assert.equal(flushed.length, 0);
  await Promise.resolve();
  assert.deepEqual(flushed, [{ id: "m1", text: "abc", reasoning: "" }]);
});

test("assistant-controller throttles rapid streamed tokens via rAF and flushes cleanly on done and stop", async () => {
  const frames = createManualFrames();
  const states: AssistantState[] = [];
  const chunks = Array.from({ length: 20 }, (_, i) => `event: delta\ndata: "t${i} "\n\n`);
  let releaseDone!: () => void;

  const fetcher: typeof fetch = async () =>
    new Response(
      new ReadableStream<Uint8Array>({
        async start(controller) {
          for (const chunk of chunks) controller.enqueue(enc.encode(chunk));
          await new Promise<void>((r) => { releaseDone = r; });
          controller.enqueue(enc.encode('event: delta\ndata: "TAIL"\n\nevent: done\ndata: {"stopReason":"end_turn"}\n\n'));
          controller.close();
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );

  const ctrl = createAssistantController((s) => states.push(s), {
    fetcher,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  const pending = ctrl.sendMessage("Stream burst");
  await new Promise((r) => setTimeout(r, 20));

  // Initial emit sent user + placeholder assistant; 20 rapid tokens are coalesced in 1 pending frame.
  const emitsBeforeFrame = states.length;
  assert.equal(frames.pendingCount(), 1);
  assert.equal(emitsBeforeFrame, 1, "20 streamed tokens must not trigger 20 synchronous UI updates");

  // Running one animation frame delivers all 20 coalesced tokens in a single update.
  frames.flushNext();
  assert.equal(states.length, 2);
  const expectedPrefix = Array.from({ length: 20 }, (_, i) => `t${i} `).join("");
  assert.equal(ctrl.getState().messages.at(-1)?.text, expectedPrefix);

  // Finish stream without firing another rAF: onDone flushes trailing token atomically.
  releaseDone();
  await pending;
  assert.equal(frames.pendingCount(), 0);
  assert.equal(ctrl.getState().streaming, false);
  assert.equal(ctrl.getState().messages.at(-1)?.text, `${expectedPrefix}TAIL`);

  ctrl.dispose();
});

test("assistant-controller preserves buffered partial tokens on stopStreaming and drops them on newChat", async () => {
  const frames = createManualFrames();
  const states: AssistantState[] = [];
  let run = 0;

  const fetcher: typeof fetch = async (_url, init) => {
    run += 1;
    const token = run === 1 ? "PARTIAL" : "STALE";
    return new Response(
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(enc.encode(`event: delta\ndata: "${token}"\n\n`));
          init?.signal?.addEventListener("abort", () => { try { controller.close(); } catch { /* closed */ } });
        },
      }),
      { headers: { "Content-Type": "text/event-stream" } },
    );
  };

  const ctrl = createAssistantController((s) => states.push(s), {
    fetcher,
    scheduleFrame: frames.scheduleFrame,
    cancelFrame: frames.cancelFrame,
  });

  const first = ctrl.sendMessage("Stop mid-frame");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(frames.pendingCount(), 1);
  ctrl.stopStreaming();
  await first;
  assert.equal(frames.pendingCount(), 0);
  assert.equal(ctrl.getState().messages.at(-1)?.text, "PARTIAL");

  const second = ctrl.sendMessage("Discard on newChat");
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(frames.pendingCount(), 1);
  ctrl.newChat();
  await second;
  assert.equal(frames.pendingCount(), 0);
  assert.equal(ctrl.getState().messages.length, 0);

  ctrl.dispose();
});

test("an unavailable chat releases the composer when switching mid-stream", async () => {
  const fetcher: typeof fetch = async (url, init) => {
    if (!String(url).endsWith("/api/assistant")) return new Response("", { status: 404 });
    return new Response(new ReadableStream({
      start(controller) { init?.signal?.addEventListener("abort", () => controller.close()); },
    }), { headers: { "Content-Type": "text/event-stream" } });
  };
  const ctrl = createAssistantController(() => {}, { fetcher });
  const turn = ctrl.sendMessage("Current conversation");
  assert.equal(ctrl.getState().streaming, true);
  await ctrl.selectThread("missing");
  await turn;
  assert.equal(ctrl.getState().streaming, false);
  assert.equal(ctrl.getState().messages.length, 1);
  assert.equal(ctrl.getState().messages[0].text, "Current conversation");
  assert.match(ctrl.getState().threadsNote ?? "", /retry/);
  ctrl.dispose();
});

test("AssistantApp uses $state.raw for heavy AssistantState snapshots", () => {
  const app = readFileSync(new URL("../src/lib/assistant/AssistantApp.svelte", import.meta.url), "utf8");
  assert.match(app, /\$state\.raw<AssistantState>/, "AssistantApp must use $state.raw for view snapshots");
});
