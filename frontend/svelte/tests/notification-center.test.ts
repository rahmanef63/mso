import assert from "node:assert/strict";
import test from "node:test";
import { createNotificationStore } from "../src/lib/shell/notifications-store.ts";
import { checkServerConnection } from "../src/lib/shell/server-connection-status.ts";

test("notification history keeps expired, evicted, and manually dismissed toasts", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 10_000 });
  const store = createNotificationStore({ maxItems: 2, defaultTtlMs: 200 });
  t.after(() => store.dispose());
  const snapshots: string[][] = [];
  const unsubscribe = store.subscribeHistory((items) => snapshots.push(items.map((item) => item.title)));

  const first = store.push({ title: "First" });
  const second = store.push({ title: "Second" });
  const third = store.push({ title: "Third" });
  assert.deepEqual(store.getItems().map((item) => item.id), [second, third]);
  assert.equal(store.dismiss(second), true);
  t.mock.timers.tick(250);

  assert.deepEqual(store.getItems(), []);
  assert.deepEqual(store.getHistory().map((item) => item.id), [third, second, first]);
  assert.equal(store.getHistory()[0].createdAt, 10_000);
  assert.deepEqual(snapshots, [[], ["First"], ["Second", "First"], ["Third", "Second", "First"]]);

  assert.equal(store.dismissHistory(second), true);
  assert.equal(store.dismissHistory(second), false);
  assert.deepEqual(store.getHistory().map((item) => item.id), [third, first]);
  unsubscribe();
  store.clear();
  assert.deepEqual(snapshots.at(-1), ["Third", "First"]);
});

test("history dismiss removes the matching live toast and clear resets session history after expiry", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const store = createNotificationStore({ defaultTtlMs: 200 });
  t.after(() => store.dispose());

  const dismissed = store.push({ title: "Dismissed" });
  const expired = store.push({ title: "Expired" });
  assert.equal(store.dismissHistory(dismissed), true);
  assert.deepEqual(store.getItems().map((item) => item.id), [expired]);
  t.mock.timers.tick(250);

  let history = store.getHistory();
  store.subscribeHistory((items) => { history = items; });
  assert.equal(history[0].id, expired);
  assert.deepEqual(store.getItems(), []);
  store.clear();
  assert.equal(history.length, 0);

  store.push({ title: "Next session" });
  assert.deepEqual(history.map((item) => item.title), ["Next session"]);
});

test("notification history is bounded and dropped when the session store is disposed", () => {
  const store = createNotificationStore({ defaultTtlMs: 0 });
  for (let i = 0; i < 70; i++) store.push({ title: `Item ${i}` });
  assert.equal(store.getHistory().length, 50);
  assert.equal(store.getHistory()[0].title, "Item 69");
  assert.equal(store.getHistory().at(-1)?.title, "Item 20");
  store.dispose();
  assert.deepEqual(store.getHistory(), []);
  assert.equal(store.push({ title: "Ignored" }), "");
});

test("connection probe verifies only a valid stats response", async () => {
  const signal = new AbortController().signal;
  const stats = {
    cpu: { pct: 18, cores: 4 },
    mem: { used: 1, total: 2 },
    disk: { used: 20, total: 40 },
    uptime: 1234,
  };
  const result = await checkServerConnection(signal, async (url, options) => {
    assert.equal(url, "/api/v1/sys/stats");
    assert.equal(options?.cache, "no-store");
    return Response.json(stats);
  });
  assert.equal(result.kind, "verified");
  assert.deepEqual(await checkServerConnection(signal, async () => Response.json({})), {
    kind: "unavailable",
    accessDenied: false,
  });
});

test("connection probe distinguishes denied access and rejects canceled results", async () => {
  const controller = new AbortController();
  assert.deepEqual(await checkServerConnection(controller.signal, async () => new Response(null, { status: 403 })), {
    kind: "unavailable",
    accessDenied: true,
  });
  const result = checkServerConnection(controller.signal, async () => {
    controller.abort();
    throw controller.signal.reason;
  });
  await assert.rejects(result, { name: "AbortError" });
});
