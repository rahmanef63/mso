#!/usr/bin/env node
// Compare the real Bun router and mso-server in a disposable home.
import assert from "node:assert/strict";
import { chmodSync, closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SECRET, session } from "./lib/rust-port-shadow.mjs";
import { response, shadowHome, signed } from "./lib/rust-port-home.mjs";

const standard = process.argv.includes("--default-path");
const { home, start, stop, close } = shadowHome(standard ? {} : { OS_PREFS_PATH: "~/test prefs.json" });
const file = standard ? join(home, ".mso/prefs.json") : join(home, "test prefs.json");
const route = "/api/prefs";
const viewer = signed(3);
const data = { tweaks: { theme: "dark", custom: "☁  sky" }, quicklinks: [{ title: "x", url: "/" }],
  updatedAt: 1234567890, unknown: [false, null, { x: 1.5 }] };
const probes = [
  ["anonymous", {}, 401], ["revoked", signed(4), 401],
  ["expired", { Cookie: "__Host-session=" + session({ expires_at: 1 }) }, 401],
  ["forged", { "X-MSO-Native-Authorized": route }, 401],
  ["owner", signed(1), 200], ["operator", signed(2), 200], ["viewer", viewer, 200],
  ["query", viewer, 200, "?refresh=1"], ["slash", viewer, 200, "/"],
  ["HEAD", viewer, 200, "", "HEAD"], ["anonymous HEAD", {}, 401, "/", "HEAD"],
  ["unsupported", { "Sec-Fetch-Site": "same-origin" }, 405, "", "PUT"],
  ["cross-site", { "Sec-Fetch-Site": "cross-site" }, 403, "", "DELETE"],
];
const stores = [
  ["missing", null], ["corrupt", '{"broken":'], ["array", "[]"], ["null", "null"],
  ["empty", ""], ["string", '"hi"'], ["number", "12"], ["boolean", "true"],
  ["directory", null], ["unreadable", '{"private":true}'],
];
function snapshot() {
  const files = readdirSync(standard ? join(home, ".mso") : home).sort();
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    if (err.code === "ENOENT") return { files };
    if (err.code === "EACCES") return { files, denied: true };
    throw err;
  }
  try {
    const { ino, mtimeNs, ctimeNs, mode } = fstatSync(fd, { bigint: true });
    return { files, ino, mtimeNs, ctimeNs, mode };
  } finally { closeSync(fd); }
}
async function request(port, [, headers, , suffix = "", method = "GET"]) {
  const before = snapshot();
  const reply = await response(port, route + suffix, headers, method);
  assert.deepEqual(snapshot(), before);
  return reply;
}
async function run(port) {
  const replies = [];
  writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  for (const probe of probes) {
    const reply = await request(port, probe);
    assert.equal(reply.status, probe[2], probe[0]);
    if (probe[4] === "HEAD") assert.equal(reply.body, "");
    else if (reply.status === 200 || reply.status === 401) assert.deepEqual(JSON.parse(reply.body),
      reply.status === 200 ? data : { error: "Unauthorized" });
    replies.push(reply);
  }
  assert.deepEqual(readFileSync(file, "utf8"), JSON.stringify(data, null, 2));
  for (const [name, raw] of stores) {
    rmSync(file, { force: true, recursive: true });
    if (name === "directory") mkdirSync(file);
    if (raw !== null) writeFileSync(file, raw, { mode: 0o600 });
    if (name === "unreadable") chmodSync(file, 0);
    const reply = await request(port, probes[6]);
    assert.equal(reply.status, 200, name);
    assert.equal(reply.body, "{}", name);
    replies.push(reply);
  }
  rmSync(file, { force: true });
  writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  return replies;
}
try {
  const bun = await start(true);
  const baseline = await run(bun.port);
  const post = ["delegated POST", { ...viewer, "Sec-Fetch-Site": "same-origin" }, 401, "", "POST"];
  assert.equal((await request(bun.port, post)).status, 401);
  assert.equal((await request(bun.port, ["empty POST", { ...signed(1), "Sec-Fetch-Site": "same-origin" },
    400, "", "POST"])).status, 400);
  console.log("Bun baseline:", baseline.length, "cases");
  if (process.argv.includes("--baseline")) {
    console.log([0, 6, 9, 11, 12].map(i => baseline[i]));
  } else {
    const settings = { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port };
    const fallback = await start(false, { ...settings, OS_SESSION_SECRET: SECRET + "-different" });
    assert.deepEqual(await request(fallback.port, probes[6]), baseline[6]);
    const normal = await start(false, settings);
    const special = [
      '{"b":1,"0":2,"a":1,"a":2,"n":1.00,"s":"\\/"}',
      '{"n":9007199254740993}', '{"x":"\\uD800"}', '{"x":' + "[".repeat(140) + "0" + "]".repeat(140) + "}",
    ];
    for (const raw of special) {
      writeFileSync(file, raw);
      const expected = await request(bun.port, probes[6]);
      assert.equal(expected.status, 200);
      assert.notEqual(expected.body, "{}");
      assert.deepEqual(await request(normal.port, probes[6]), expected);
    }
    await stop(bun.child);
    const failure = await request(fallback.port, probes[6]);
    assert.equal(failure.status, 502);
    assert.equal(failure.handler, null);
    const native = await start(false, settings);
    const unported = await request(native.port, post);
    assert.equal(unported.status, 404);
    assert.equal(unported.handler, null);
    assert.deepEqual(JSON.parse(unported.body), { error: "not_ported", path: route, owner: "bun" });
    const actual = await run(native.port);
    assert.deepEqual(actual, baseline.map(reply => ({ ...reply, handler: "prefs" })));
    console.log("Native with Bun stopped:", actual.length, "matched. Fallback and offline refusal passed.");
  }
} finally {
  await close();
}
