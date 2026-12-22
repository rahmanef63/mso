import assert from "node:assert/strict";
import { test } from "node:test";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

/** A host whose assistant stream sends one chunk and then stays open. */
async function midReply() {
  const writes: any[] = [], deleted: string[] = [];
  const ctrl = createAssistantController(() => {}, {
    requestFrame: (cb: () => void) => { cb(); return 1; }, cancelFrame: () => {},
    fetcher: (async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url === "/api/assistant") {
        return new Response(new ReadableStream({
          start(c) { c.enqueue(new TextEncoder().encode('event: delta\ndata: "Half an answer"\n\n')); },
        }), { headers: { "Content-Type": "text/event-stream" } });
      }
      if (init?.method === "POST") { writes.push(JSON.parse(String(init.body))); return Response.json({ ok: true, id: "x" }); }
      if (init?.method === "DELETE") { deleted.push(url); return Response.json({ ok: true }); }
      if (url === "/api/threads?id=t1") {
        return Response.json({ id: "t1", title: "Other", createdAt: 1, updatedAt: 2, messages: [{ id: "m", role: "user", text: "hi" }], history: [] });
      }
      return Response.json({ threads: [{ id: "t1", title: "Other", createdAt: 1, updatedAt: 2 }] });
    }) as typeof fetch,
  } as any);
  await ctrl.loadWorkspace();
  void ctrl.sendMessage("Why is the disk full?");
  await settle();
  return { ctrl, writes, deleted };
}

for (const [name, leave] of [
  ["starting a new chat", (c: any) => c.newChat()],
  ["opening another chat", (c: any) => c.selectThread("t1")],
  ["closing the window", (c: any) => c.dispose()],
] as const) {
  test(`${name} mid-reply keeps the prompt and the partial answer in history`, async () => {
    const { ctrl, writes } = await midReply();
    await leave(ctrl);
    await settle();
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].messages.map((m: any) => m.text), ["Why is the disk full?", "Half an answer"]);
    assert.match(writes[0].messages[1].error, /interrupted/);
    ctrl.dispose();
    await settle();
    assert.equal(writes.length, 1, "leaving twice must not save twice");
  });
}

test("Stop saves the partial answer, and the next turn stays in the same chat", async () => {
  const { ctrl, writes } = await midReply();
  const id = ctrl.getState().activeThreadId;
  ctrl.stopStreaming();
  await settle();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].id, id);
  assert.equal(writes[0].messages[1].error, undefined);
  ctrl.dispose();
});

test("deleting the chat that is still streaming does not write it back", async () => {
  const { ctrl, writes, deleted } = await midReply();
  await ctrl.deleteThread(ctrl.getState().activeThreadId!);
  ctrl.dispose();
  await settle();
  assert.equal(deleted.length, 1);
  assert.equal(writes.length, 0);
});
