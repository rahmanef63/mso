#!/usr/bin/env node
// Demonstrate why a second in-process limiter cannot safely take Files POSTs.
import assert from "node:assert/strict";
import { join } from "node:path";
import { setImmediate as tick } from "node:timers/promises";
import { capture, delta, fixture, inspect, response, routes } from "./lib/rust-port-mutation-home.mjs";
import { device } from "./lib/rust-port-shadow.mjs";

const success = { mkdir: { kind: "dir" }, write: { ok: true } };
const input = path => ({ path: "~/box/" + path, content: "written" });
const event = (name, target, id = 1) => ({ action: "fs." + name, actor: device(id), ip: null,
  ...(target ? { target, ok: true } : { ok: false, detail: "rate-limited" }) });
const repeat = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const sortEvents = events => events.map(e => JSON.stringify(Object.entries(e).sort())).sort();

async function admission(f, primary, other, name, a, b) {
  const before = capture(f.home);
  const limited = { error: "Too many " + name + " requests, slow down" };
  // Neither unauthenticated nor cross-site requests should consume owner slots.
  response(await primary.post(name, {}, { actor: 0 }), 401, { error: "unauthorized" });
  response(await primary.post(name, {}, { headers: { "Sec-Fetch-Site": "cross-site" } }),
    403, { error: "cross_origin_blocked" });
  for (let i = 0; i < 119; ++i) {
    response(await primary.post(name, {}), 400, { error: "Invalid request: path" });
  }
  assert.deepEqual(capture(f.home), before);
  const replies = await repeat(6, i => primary.post(name, input(name + i)));
  const winner = replies.findIndex(r => r.status === 200);
  assert.notEqual(winner, -1);
  for (const [i, r] of replies.entries()) {
    if (i === winner) response(r, 200, success[name]);
    else response(r, 429, limited);
    a.push(event(name, i === winner && input(name + i).path));
  }
  const second = input(name + "-second"), independent = input(name + "-independent");
  response(await primary.post(name, second, { actor: 5 }), 200, success[name]);
  a.push(event(name, second.path, 5));
  response(await other.post(name, independent), 200, success[name]);
  b.push(event(name, independent.path));
  response(await primary.post(name, input(name + "-still-limited")), 429, limited);
  a.push(event(name));
  const after = capture(f.home);
  const keys = [name + winner, name + "-second", name + "-independent"].map(x => "box/" + x);
  delta(before, after, keys);
  for (const key of keys) {
    assert.equal(after[key].mode, name === "mkdir" ? 0o700 : 0o600);
    assert.equal(after[key].data, name === "mkdir" ? null : "written");
  }
}

async function concurrent(f, server, expected) {
  const before = capture(f.home);
  const path = "~/box/script";
  const payloads = Array.from({ length: 6 }, (_, i) => String(i).repeat(192 * 1024));
  const allowed = new Set([before["box/script"].data, ...payloads]);
  let complete = 0, observations = 0;
  const pending = Promise.allSettled(payloads.map(async content => {
    try {
      const result = await server.post("write", { path, content });
      response(result, 200, success.write);
      expected.push(event("write", path));
    } finally { ++complete; }
  }));
  // Sample the destination through one descriptor, never a writer's temp file.
  try {
    while (complete < payloads.length) {
      const row = inspect(join(f.root, "script"));
      assert.ok(allowed.has(row.data), "partial write visible");
      assert.equal(row.mode, 0o750);
      ++observations;
      await tick();
    }
  } finally {
    const failed = (await pending).find(result => result.status === "rejected");
    if (failed) throw failed.reason;
  }
  assert.ok(observations > 0);
  const after = capture(f.home);
  delta(before, after, ["box/script"]);
  assert.ok(payloads.includes(after["box/script"].data));
  assert.equal(after["box/script"].mode, 0o750);
  const shared = input("shared/sub");
  await repeat(6, async () => {
    response(await server.post("mkdir", shared), 200, success.mkdir);
    expected.push(event("mkdir", shared.path));
  });
  const last = capture(f.home);
  delta(after, last, ["box/shared", "box/shared/sub"]);
  for (const key of ["box/shared", "box/shared/sub"]) {
    assert.equal(last[key].mode, 0o700);
    assert.equal(last[key].data, null);
  }
  return observations;
}

const f = fixture();
try {
  const primary = await f.start(true), other = await f.start(true);
  const a = [], b = [];
  for (const name of routes) await admission(f, primary, other, name, a, b);
  const observations = await concurrent(f, other, b);
  for (const [server, expected] of [[primary, a], [other, b]]) {
    assert.deepEqual(sortEvents(await server.audit(expected.length)), sortEvents(expected));
  }
  console.log("Files admission and races", { actions: routes.length, events: a.length + b.length, observations });
} finally {
  await f.close();
}
