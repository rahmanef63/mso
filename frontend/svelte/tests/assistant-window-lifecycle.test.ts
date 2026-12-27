import assert from "node:assert/strict";
import test from "node:test";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";
import { sse } from "./assistant-refactor-fixtures.ts";

test("an incomplete response remains retryable and does not save as a completed turn", async () => {
  let fail = true;
  const writes: string[] = [];
  const ctrl = createAssistantController(() => {}, {
    fetcher: async (input, init) => {
      if (String(input) === "/api/assistant") {
        if (fail) return sse(['event: delta\ndata: "Partial"\n\n']);
        return sse(['event: delta\ndata: "Complete"\n\nevent: done\ndata: {}\n\n']);
      }
      if (init?.method === "POST") writes.push(String(init.body));
      return Response.json({ threads: [] });
    },
  });
  await ctrl.loadWorkspace();
  await ctrl.sendMessage("Check status");
  assert.equal(ctrl.getState().messages.at(-1)?.text, "Partial");
  assert.match(ctrl.getState().messages.at(-1)?.error ?? "", /ended before it finished/);
  assert.equal(ctrl.getState().streaming, false);
  assert.deepEqual(writes, []);
  fail = false;
  await ctrl.retryLast();
  assert.equal(ctrl.getState().messages.at(-1)?.text, "Complete");
  assert.equal(writes.length, 1);
  ctrl.dispose();
});

test("an obsolete turn settling cannot remove the current turn's abort controller", async () => {
  let finishOld!: (response: Response) => void;
  let finishNew!: (response: Response) => void;
  let newSignal: AbortSignal | null | undefined;
  const ctrl = createAssistantController(() => {}, {
    fetcher: async (_input, init) => {
      const { messages } = JSON.parse(String(init?.body));
      if (messages[0].text === "Old chat") return new Promise((resolve) => { finishOld = resolve; });
      newSignal = init?.signal;
      return new Promise((resolve) => { finishNew = resolve; });
    },
  });
  const oldTurn = ctrl.sendMessage("Old chat");
  ctrl.newChat();
  const newTurn = ctrl.sendMessage("New chat");
  finishOld(sse(['event: delta\ndata: "Old response"\n\nevent: done\ndata: {}\n\n']));
  await oldTurn;
  assert.equal(ctrl.getState().streaming, true);
  ctrl.stopStreaming();
  assert.equal(newSignal?.aborted, true);
  finishNew(sse(['event: delta\ndata: "Late response"\n\nevent: done\ndata: {}\n\n']));
  await newTurn;
  assert.deepEqual(ctrl.getState().messages.map((message) => message.text), ["New chat"]);
  ctrl.dispose();
});

test("deleting a chat waits for its pending save and keeps it visible when deletion fails", async () => {
  let finishSave!: (response: Response) => void;
  let deleteCount = 0;
  const ctrl = createAssistantController(() => {}, {
    fetcher: async (input, init) => {
      if (String(input) === "/api/assistant") return sse(['event: delta\ndata: "Answer"\n\nevent: done\ndata: {}\n\n']);
      if (init?.method === "POST") return new Promise((resolve) => { finishSave = resolve; });
      if (init?.method === "DELETE") {
        return ++deleteCount === 1 ? Response.json({}, { status: 503 }) : Response.json({ ok: true });
      }
      return Response.json({ threads: [] });
    },
  });
  await ctrl.loadWorkspace();
  await ctrl.sendMessage("Check status");
  const id = ctrl.getState().activeThreadId!;
  const deleting = ctrl.deleteThread(id);
  assert.equal(deleteCount, 0);
  finishSave(Response.json({ ok: true, id }));
  assert.equal(await deleting, false);
  assert.equal(ctrl.getState().activeThreadId, id);
  assert.match(ctrl.getState().threadsNote ?? "", /Could not delete/);
  assert.equal(await ctrl.deleteThread(id), true);
  assert.equal(ctrl.getState().activeThreadId, null);
  assert.deepEqual(ctrl.getState().threads, []);
  ctrl.dispose();
});

for (const [status, error] of [[403, "model_disabled"], [503, "model_preferences_unavailable"]] as const) {
  test(`Alfa ${status} restores once and excludes the rejected prompt on manual resend`, async () => {
    const requests: string[][] = [], restored: string[] = [];
    const ctrl = createAssistantController(() => {}, {
      onModelRejected: (_, prompt) => restored.push(prompt),
      fetcher: async (url, init) => {
        if (String(url) === "/api/threads") return Response.json({ threads: [] });
        assert.equal(String(url), "/api/assistant");
        requests.push(JSON.parse(String(init?.body)).messages.map((m: { text: string }) => m.text));
        return requests.length === 1 ? Response.json({ error }, { status })
          : sse(['event: delta\ndata: "OK"\n\nevent: done\ndata: {}\n\n']);
      },
    });
    await ctrl.sendMessage("Original");
    assert.deepEqual(restored, ["Original"]);
    assert.deepEqual(requests, [["Original"]]);
    assert.deepEqual(ctrl.getState().messages, []);
    assert.ok(ctrl.getState().error);
    assert.equal(ctrl.getState().streaming, false);
    await ctrl.sendMessage(`${restored[0]} edited`);
    assert.deepEqual(requests, [["Original"], ["Original edited"]]);
    ctrl.dispose();
  });
}

test("a late rejection cannot restore into a different chat", async () => {
  let finish!: (r: Response) => void;
  const restored: string[] = [];
  const ctrl = createAssistantController(() => {}, {
    onModelRejected: (_, text) => restored.push(text),
    fetcher: async () => new Promise<Response>(resolve => { finish = resolve; }),
  });
  const turn = ctrl.sendMessage("Old");
  ctrl.newChat();
  finish(Response.json({ error: "model_disabled" }, { status: 403 }));
  await turn;
  assert.deepEqual(restored, []);
  assert.equal(ctrl.getState().activeThreadId, null);
  ctrl.dispose();
});
