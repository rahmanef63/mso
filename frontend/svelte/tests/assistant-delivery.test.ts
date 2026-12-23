import { test } from "node:test";
import assert from "node:assert/strict";
import { createAssistantController } from "../src/lib/assistant/assistant-controller.ts";
import { roomRecipients } from "../src/lib/assistant/room-delivery.ts";
import { toWireHistory, markInterruption } from "../src/lib/assistant/assistant-thread-identity.ts";
import { createCockpitFetcher } from "./assistant-refactor-fixtures.ts";

async function setup(receipts: unknown[] = []) {
  const host = createCockpitFetcher();
  const sends: object[] = [], runs: object[] = [], saves: object[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const body = init?.body && JSON.parse(String(init.body));
    if (String(input) === "/api/v1/alfa/peers") {
      if (init?.method === "POST") {
        sends.push(body);
        return Response.json(receipts.shift() ?? {}, { status: 200 });
      }
      return Response.json({ peers: [
        { id: "a", alias: "peer", available: true, grant: "demo-opaque-handle" },
        { id: "b", alias: "no-grant", available: true },
      ] });
    }
    if (String(input) === "/api/v1/agent-profiles/run") runs.push(body);
    if (String(input) === "/api/threads" && body) saves.push(body);
    return host(input, init);
  };
  const ctrl = createAssistantController(() => {}, { fetcher });
  await ctrl.loadWorkspace();
  const find = (id: string) => roomRecipients(ctrl.getState()).find(r => r.id === id)!;
  const request = (id: string) => ({ recipient: find(id), requestId: "r-" + id, text: "Only for " + id, confirmed: true });
  const settled = async () => {
    for (let i = 0; i < 20 && ctrl.getState().streaming; i++) await new Promise(r => setTimeout(r, 0));
    assert.equal(ctrl.getState().streaming, false);
  };
  return { ctrl, sends, runs, saves, request, settled };
}

test("consent and current identity are required even outside the composer", async t => {
  const { ctrl, sends, runs, request } = await setup();
  t.after(ctrl.dispose);
  for (const id of ["p1", "a"]) {
    const action = request(id);
    assert.equal(ctrl.submit({ ...action, confirmed: false }), false);
    assert.equal(ctrl.submit({ ...action, recipient: { ...action.recipient, label: "swapped" } }), false);
  }
  assert.equal(ctrl.submit({ ...request("p1"), recipient: { ...request("p1").recipient, revision: 1 } }), false);
  assert.equal(ctrl.submit(request("b")), false);
  assert.deepEqual([sends, runs], [[], []]);
});

test("owner, profile and peer conversations stay out of Alfa history and each other's prompts", async t => {
  const { ctrl, sends, runs, saves, request, settled } = await setup([{ peerId: "a", state: "MESSAGE", text: "Received." }]);
  t.after(ctrl.dispose);
  for (const id of ["owner", "p1", "a"]) {
    assert.equal(ctrl.submit(request(id)), true);
    await settled();
    assert.equal(ctrl.submit(request(id)), false);
  }
  await ctrl.retryLast();
  assert.equal(runs.length, 1);
  assert.equal(sends.length, 1);
  assert.deepEqual(sends[0], { peerId: "a", grant: "demo-opaque-handle", consent: true, message: "Only for a" });
  assert.doesNotMatch(JSON.stringify(runs), /Only for owner/);
  assert.ok(saves.length);
  assert.doesNotMatch(JSON.stringify([saves, ctrl.getState()]), /demo-opaque-handle/);
  const messages = ctrl.getState().messages;
  assert.equal(messages.at(-1)?.text, "Received.");
  assert.deepEqual(toWireHistory([...messages, { id: "legacy", role: "user", text: "Old task" },
    { id: "result", role: "assistant", text: "Old reply", profileName: "Ops" },
    { id: "normal", role: "user", text: "For Alfa" }]), [{ role: "user", text: "For Alfa" }]);
});

test("a pending peer task is read once per check and never resubmitted", async t => {
  const { ctrl, sends, request, settled } = await setup([
    { peerId: "a", state: "TASK_STATE_WORKING", taskId: "t1" },
    { peerId: "a", state: "TASK_STATE_COMPLETED", taskId: "t2", text: "Unrelated" },
    { peerId: "a", state: "TASK_STATE_COMPLETED", taskId: "t1", text: "Reviewed" },
  ]);
  t.after(ctrl.dispose);
  ctrl.submit(request("a"));
  await settled();
  const id = ctrl.getState().messages.at(-1)!.id;
  assert.equal(ctrl.canCheck(id), true);
  await Promise.all([ctrl.checkTask(id), ctrl.checkTask(id)]);
  assert.equal(sends.length, 2);
  assert.doesNotMatch(JSON.stringify(ctrl.getState()), /Unrelated/);
  await ctrl.checkTask(id);
  assert.equal(ctrl.getState().messages.at(-1)?.text, "Reviewed");
  assert.equal(ctrl.canCheck(id), false);
  await ctrl.checkTask(id);
  assert.equal(sends.length, 3);
  assert.equal(sends.filter(x => "message" in x).length, 1);
});

test("unrecognized peer replies stay unconfirmed, including after stop or retry", async t => {
  const { ctrl, sends, request, settled } = await setup([{ peerId: "b", state: "MESSAGE", text: "Unexpected" }]);
  t.after(ctrl.dispose);
  ctrl.submit(request("a"));
  await settled();
  const last = ctrl.getState().messages.at(-1)!;
  assert.equal(last.status, "unknown");
  assert.equal(last.text, "");
  assert.equal(markInterruption([{ ...last, error: undefined, status: "running" }])[0].status, "unknown");
  await ctrl.retryLast();
  assert.equal(sends.length, 1);
});
