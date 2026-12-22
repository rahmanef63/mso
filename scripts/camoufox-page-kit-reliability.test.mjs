import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { createReader, createSettler, snapshot } from "../claude-skills/mso-camoufox/scripts/page-kit.mjs";

const timeout = { timeout: 8_000 };
const url = "https://fixture.invalid/local";
const never = () => new Promise(() => {});
function gate() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}
const fake = (more) => Object.assign(new EventEmitter(), {
  url: () => url, waitForLoadState: async () => {}, evaluate: async () => 0,
}, more);
const locator = (ariaSnapshot, innerText) => () => ({ ariaSnapshot, innerText });
const bad = async () => { throw new Error("private fixture transport error"); };
async function settle(page, settings) {
  const tracker = createSettler(page);
  try { return await tracker.settle(settings); }
  finally { tracker.dispose(); assert.equal(page.listenerCount("request"), 0); }
}

test("a DOM busy probe failure is unknown, not a successful zero", timeout, async () => {
  for (const read of [bad, async () => null]) {
    const got = await settle(fake({ evaluate: read }), { timeoutMs: 2_000, quietMs: 0, pollMs: 1 });
    assert.equal(got.settled, false);
    assert.equal(got.reason, "probe_unavailable");
    assert.equal(got.busy, null);
  }
});

test("a stalled busy probe returns by the budget without needing the probe to finish", timeout, async () => {
  const delayed = gate();
  const p = fake({ evaluate: () => delayed.promise });
  try {
    const got = await settle(p, { timeoutMs: 120, quietMs: 0, pollMs: 1 });
    assert.equal(got.settled, false);
    assert.equal(got.reason, "timeout");
    assert.equal(got.busy, null);
  } finally { delayed.resolve(0); }
});

test("failed and unresponsive document-load observations do not probe or report ready", timeout, async () => {
  for (const [load, reason] of [[bad, "load_unavailable"], [never, "timeout"]]) {
    let calls = 0;
    const got = await settle(fake({ waitForLoadState: load, evaluate: async () => ++calls }), {
      timeoutMs: reason === "timeout" ? 120 : 2_000, quietMs: 0, pollMs: 1,
    });
    assert.equal(got.settled, false); assert.equal(got.reason, reason);
    assert.equal(calls, 0); assert.equal(got.busy, null);
  }
});

test("an empty change is returned only for an observed, genuinely blank page", timeout, async () => {
  let mode = "first";
  const nonblank = "heading\nstable\nold";
  const p = fake({ locator: locator(async () => {
    if (mode === "first") return nonblank;
    if (mode === "failed") return bad();
    if (mode === "updated") return nonblank.replace("old", "new");
    return "";
  }, async () => mode === "blank" ? "" : bad()) });
  const read = createReader(p);
  assert.equal((await read()).full, nonblank);
  mode = "failed";
  assert.deepEqual(await read(), { url, unavailable: true, reason: "snapshot_unavailable" });
  mode = "updated";
  assert.deepEqual((await read()).diff, { unchanged: false, added: ["new"], removed: ["old"], truncated: false });
  mode = "blank";
  assert.deepEqual((await read()).diff.removed, ["heading", "stable", "new"]);
});

test("a first failed read doesn't initialize a diff baseline or leak a transport error", timeout, async () => {
  let failing = true;
  const p = fake({ locator: locator(async () => failing ? bad() : "first good observation", bad) });
  const read = createReader(p);
  assert.deepEqual(await read(), { url, unavailable: true, reason: "snapshot_unavailable" });
  failing = false;
  assert.deepEqual(await read(), { url, full: "first good observation" });
});

test("a hung ARIA observation leaves time for text; late fulfillment cannot overwrite it", timeout, async () => {
  let mode = "late";
  const late = gate();
  const p = fake({ locator: locator(async () => mode === "late" ? late.promise : "fallback\nnext", async () => "fallback") });
  const read = createReader(p);
  try { assert.equal((await read({ timeoutMs: 1_200 })).full, "fallback"); }
  finally { late.resolve("stale result"); }
  mode = "normal";
  assert.deepEqual((await read()).diff, { unchanged: false, added: ["next"], removed: [], truncated: false });
});

test("a completely unresponsive snapshot can't take a second timeout or become an empty diff", timeout, async () => {
  const p = fake({ locator: locator(never, never) });
  assert.deepEqual(await createReader(p)({ timeoutMs: 200 }), {
    url, unavailable: true, reason: "snapshot_timeout",
  });
  await assert.rejects(snapshot(p, { timeoutMs: 0 }), { code: "snapshot_timeout" });
});

test("a document change mid-read does not contaminate the previous URL", timeout, async () => {
  let location = url, flip = false;
  const p = fake({ url: () => location, locator: locator(async () => {
    if (flip) location = url + "/changed";
    return flip ? "belongs to another page" : "confirmed";
  }, bad) });
  const read = createReader(p);
  assert.deepEqual(await read(), { url, full: "confirmed" });
  flip = true; assert.deepEqual(await read(), { url, unavailable: true, reason: "document_changed" });
  flip = false; location = url;
  assert.equal((await read()).diff.unchanged, true);
});

test("a normal probe still reports the existing success shape", timeout, async () => {
  const got = await settle(fake(), { timeoutMs: 2_000, quietMs: 0, pollMs: 1 });
  assert.equal(got.settled, true); assert.equal(got.pending, 0); assert.equal(got.busy, 0);
  assert.ok(got.waitedMs >= 0); assert.ok(!("reason" in got));
});
