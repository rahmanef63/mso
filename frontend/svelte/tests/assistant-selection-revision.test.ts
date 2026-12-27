import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createAssistantController, type AssistantControllerOptions } from "../src/lib/assistant/assistant-controller.ts";
import { roomRecipients } from "../src/lib/assistant/room-delivery.ts";

const A = "a".repeat(64), B = "b".repeat(64);
const primary = "fixture/main", alternate = "fixture/other";

function listing(revision: string, disabled: string[] = [], expiresAt = Date.now() + 60_000) {
  const alfa = { revision, disabled, expiresAt, models: ["main", "other"], status: "verified" };
  return Response.json({ provider: "fixture", model: "main", providers: [{ id: "fixture", hasKey: true, alfa }] });
}

function setup(t: TestContext, replies: (Response | Promise<Response>)[], restored?: AssistantControllerOptions["restored"]) {
  const calls: string[] = [];
  const signals: (AbortSignal | null | undefined)[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    calls.push(String(input));
    if (String(input) !== "/api/config") return new Response(null, { status: 403 });
    signals.push(init?.signal);
    return replies.shift() ?? new Response(null, { status: 500 });
  };
  const ctrl = createAssistantController(() => {}, { fetcher, restored });
  t.after(ctrl.dispose);
  async function assertBlocked() {
    const recipient = roomRecipients(ctrl.getState()).find(r => r.kind === "alfa")!;
    const count = calls.length;
    assert.equal(ctrl.submit({ recipient, requestId: "turn-" + count, text: "Hold draft", confirmed: true }), false);
    await ctrl.sendMessage("Hold draft");
    assert.equal(calls.length, count);
    assert.equal(ctrl.getState().messages.length, 0);
    assert.match(ctrl.getState().error ?? "", /Choose an available model/);
  }
  return { ctrl, signals, assertBlocked };
}

test("legacy restored model without a revision requires an explicit choice across refreshes", async t => {
  const { ctrl, assertBlocked } = setup(t, [listing(A), listing(A), listing(A)], { selectedModel: primary });
  await ctrl.loadModels();
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, "");
  await assertBlocked();
  ctrl.selectModel(alternate);
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, alternate);
  assert.equal(ctrl.getState().selectedRevision, A);
});

test("failed refresh blocks the previous account and recovery cannot adopt a new account's default", async t => {
  const outage = new Response(null, { status: 503 });
  const { ctrl, assertBlocked } = setup(t, [listing(A), outage, listing(B)]);
  await ctrl.loadModels();
  ctrl.selectModel(alternate);
  await ctrl.loadModels();
  assert.equal(ctrl.getState().providerReady, false);
  assert.deepEqual(ctrl.getState().models, []);
  assert.ok(ctrl.getState().error);
  await assertBlocked();
  await ctrl.loadModels();
  assert.equal(ctrl.getState().error, null);
  assert.equal(ctrl.getState().selectedModel, "");
  await assertBlocked();
  ctrl.selectModel(primary);
  assert.equal(ctrl.getState().selectedRevision, B);
});

test("late success or failure cannot overwrite a newer explicit selection", async t => {
  for (const stale of [listing(A), new Response(null, { status: 503 })]) {
    let release!: (value: Response) => void;
    const delayed = new Promise<Response>(resolve => { release = resolve; });
    const { ctrl, signals } = setup(t, [delayed, listing(B)]);
    const first = ctrl.loadModels();
    await ctrl.loadModels();
    assert.equal(signals[0]?.aborted, true);
    ctrl.selectModel(alternate);
    release(stale);
    await first;
    const state = ctrl.getState();
    assert.equal(state.selectedModel, alternate);
    assert.equal(state.selectedRevision, B);
    assert.deepEqual(state.models.map(m => m.revision), [B, B]);
    assert.equal(state.modelsLoading, false);
    assert.equal(state.error, null);
  }
});

test("hiding the active default while refreshing never redirects a draft to its sibling", async t => {
  let release!: (value: Response) => void;
  const delayed = new Promise<Response>(resolve => { release = resolve; });
  const { ctrl, assertBlocked } = setup(t, [listing(A), delayed]);
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedModel, primary);
  const refresh = ctrl.loadModels();
  assert.equal(ctrl.getState().modelsLoading, true);
  await assertBlocked();
  release(listing(A, ["main"]));
  await refresh;
  assert.deepEqual(ctrl.getState().models.map(m => m.ref), [alternate]);
  assert.equal(ctrl.getState().providerReady, true);
  assert.notEqual(ctrl.getState().selectedModel, alternate);
  await assertBlocked();
});

test("a still-rendered model expires at its exact deadline before the next refresh", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 10_000 });
  const { ctrl, assertBlocked } = setup(t, [listing(A, [], 10_100)]);
  await ctrl.loadModels();
  assert.equal(ctrl.getState().selectedRevision, A);
  t.mock.timers.tick(100);
  assert.equal(ctrl.getState().models.length, 2);
  await assertBlocked();
});
