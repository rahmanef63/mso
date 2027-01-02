#!/usr/bin/env node
// Freeze the actual Bun mutation contract and prove that a read grant cannot
// enable writes. A Rust refusal is NOT a matching mutation or a migrated route.
import assert from "node:assert/strict";
import { capture, delta, fixture, response, routes, target } from "./lib/rust-port-mutation-home.mjs";
import { device } from "./lib/rust-port-shadow.mjs";

const outside = "Path outside writable roots";
const sensitive = "Access to credential/sensitive files is blocked";
const success = { mkdir: { kind: "dir" }, write: { ok: true } };
const bad = key => "Invalid request: " + key;
const cases = [];
function add(name, input, status, error, options = {}) {
  cases.push({ name, input, status, error, ...options });
}
for (const name of routes) {
  const input = { path: "~/box/denied", content: "never" };
  for (const actor of [0, 2, 3, 4]) add(name, input, 401, "unauthorized", { actor });
  add(name, input, 403, "cross_origin_blocked", { headers: { "Sec-Fetch-Site": "cross-site" } });
  add(name, input, 401, "unauthorized", { actor: 3, headers: { "X-MSO-Native-Files": target("read") } });
  add(name, "{", 400, bad("path"));
  add(name, { path: "   " }, 400, bad("path"));
  add(name, { path: 4 }, 400, bad("path"));
  for (const path of ["~/box-sibling/no", "~/box/../box-sibling/no", "~/box/escape/no", "/"]) {
    add(name, { path, content: "never" }, 400, outside, { audited: true });
  }
  for (const path of ["~/box/.env.local", "~/box/id_ed25519"]) {
    add(name, { path, content: "never" }, 400, sensitive, { audited: true });
  }
}
const mkdir = (path, status, error, changed, extra) =>
  add("mkdir", { path }, status, error, { audited: true, changed, ...extra });
const write = (path, content, status, error, changed, extra) =>
  add("write", { path, content }, status, error, { audited: true, changed, ...extra });

mkdir("~/box", 200);
mkdir("~/box/a/b", 200, null, ["box/a", "box/a/b"], { suffix: "/?test=1" });
mkdir("~/box/a/b", 200);
mkdir("~/box/existing", 200);
mkdir("~/box/script", 404, "Not found");
mkdir("~/box/inside", 404, "Not found");
mkdir("~/box/partial/deny-leaf", 403, "Permission denied", ["box/partial"]);
add("write", { path: "~/box/script" }, 400, bad("content"));
add("write", { path: "~/box/script", content: 1 }, 400, bad("content"));
write("~/box", "", 400, outside);
write("~/box/missing/file", "", 404, "Not found");
write("~/box/new", "text 🌱\n", 200, null, ["box/new"], { suffix: "/?test=1" });
write("~/box/new", "", 200, null, ["box/new"]);
write("~/box/inside/file", "inner", 200, null, ["box/existing/file"]);
write("~/box/link", "own", 200, null, ["box/link"]);
write("~/box/existing", "not a directory", 500, "Operation failed", [], { touched: ["box"] });
write("~/box/rollback", "not committed", 403, "Permission denied", [], { touched: ["box"] });
// This endpoint does not implement the guarded upload/draft contract.
add("write", { path: "~/box/script", content: "replacement", overwrite: false,
  conflict: "error", expectedSha256: "0".repeat(64), draft: true }, 200, null,
{ audited: true, changed: ["box/script"] });

function checkEffect(before, after, c) {
  delta(before, after, c.changed, c.touched);
  for (const key of c.changed ?? []) {
    const row = after[key], prior = before[key];
    assert.equal(row.uid, before.box.uid);
    assert.equal(row.gid, before.box.gid);
    if (c.name === "mkdir") {
      assert.equal(row.data, null);
      assert.equal(row.mode, 0o700);
    } else {
      assert.equal(row.data, c.input.content);
      assert.equal(row.mode, prior?.mode ?? 0o600);
      assert.notEqual(row.ino, prior?.ino);
    }
  }
}

const f = fixture();
try {
  const bun = await f.start(true, {}, true);
  const { port } = bun;
  const read = await bun.grant("read");
  assert.equal(read.status, 204);
  assert.ok(read.headers["x-mso-native-files-policy"]);
  for (const name of routes) {
    const r = await bun.grant(name);
    assert.equal(r.status, 403);
    assert.equal(r.headers["x-mso-native-files-policy"], undefined);
  }
  const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + port });
  const expected = [];
  for (const c of cases) {
    const before = capture(f.home);
    const refused = await rust.post(c.name, c.input, c);
    assert.equal(refused.status, 404);
    assert.equal(JSON.parse(refused.body).error, "not_ported");
    assert.equal(refused.headers["x-mso-native-handler"], undefined);
    assert.deepEqual(capture(f.home), before);
    const r = await bun.post(c.name, c.input, c);
    response(r, c.status, c.error ? { error: c.error } : success[c.name]);
    checkEffect(before, capture(f.home), c);
    if (c.audited) expected.push(c);
  }
  const events = await bun.audit(expected.length);
  for (const [i, event] of events.entries()) {
    const c = expected[i];
    const { detail, ...one } = event;
    assert.deepEqual(one, { actor: device(1), action: "fs." + c.name, ip: null,
      target: c.input.path, ok: c.status === 200 });
    if (c.status === 200) assert.equal(detail, undefined);
    else if (c.status === 400) assert.equal(detail, "HostError: " + c.error);
    else if (c.status === 403) assert.equal(detail, "Error: synthetic permission failure");
    else assert.match(detail, /^Error: (ENOTDIR|EISDIR|ENOENT):/);
  }
  await f.stop(bun.child);
  const final = capture(f.home);
  for (const name of routes) {
    const r = await rust.post(name, { path: "~/box/offline", content: "never" });
    assert.equal(r.status, 404);
    assert.equal(JSON.parse(r.body).error, "not_ported");
  }
  assert.deepEqual(capture(f.home), final);
  assert.deepEqual(await rust.audit(0), []);
  const demo = await f.start(true, { NEXT_PUBLIC_OS_DEMO: "1" });
  const demoBefore = capture(f.home);
  for (const name of routes) {
    response(await demo.post(name, { path: "~/box/demo", content: "never" }), 401,
      { error: "unauthorized" });
  }
  await f.stop(demo.child);
  assert.deepEqual(capture(f.home), demoBefore);
  assert.deepEqual(await demo.audit(0), []);
  console.log("Bun contract and Rust hold", { bun: cases.length + routes.length, events: events.length,
    rustRefusals: cases.length + 2, writeGrantsDenied: 2 });
} finally {
  await f.close();
}
