#!/usr/bin/env node
// Differential Bun vs mso-server checks for GET /api/memory.
// Disposable homes only: no real memory store, credentials or services.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome } from "./lib/rust-port-home.mjs";
import { freePort, send } from "./lib/rust-port-shadow.mjs";
import { MARKER, PATH, UNPORTED, alternateHost, memoryFile, memoryStates, normalizeReply, owner, resetMemory, viewer, writeMemoryRaw } from "./lib/rust-port-owner-memory.mjs";
const ROOT = fileURLToPath(new URL("../", import.meta.url));
const states = memoryStates();
let comparisons = 0;
function preparedHome(env = {}) {
  const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...env });
  try { execFileSync("ln", ["-s", join(ROOT, "public"), join(f.home, "../public")]); } catch { /* already linked */ }
  return f;
}
async function startPair(f, settings = {}) {
  const bun = await f.start(true, settings);
  const rust = await f.start(false, { ...settings, MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  return { bun, rust };
}
async function compareRequests(port, state, native) {
  const replies = [];
  for (const req of state.requests) {
    const reply = await send(port, req.target, { headers: req.headers, method: req.method });
    const where = state.name + " " + req.method + " " + req.target;
    assert.equal(reply.headers["x-mso-native-handler"], native ? (req.kind === "native" ? MARKER : undefined) : undefined, where + " marker");
    if (req.method === "HEAD") assert.equal(reply.body, "", where + " HEAD body");
    if (req.expectedError) {
      assert.equal(reply.status, req.expectedStatus, where + " status");
      assert.equal(JSON.parse(reply.body).error, req.expectedError, where + " error");
    }
    replies.push(normalizeReply(reply)); comparisons++;
  }
  return replies;
}
async function checkBoth(bun, rust, target, opts) {
  const expected = normalizeReply(await send(bun.port, target, opts));
  assert.equal(expected.status, 200, "Bun status for " + target);
  const reply = await send(rust.port, target, opts);
  assert.equal(reply.headers["x-mso-native-handler"], MARKER, "Rust marker for " + target);
  assert.deepEqual(normalizeReply(reply), expected, "Rust reply for " + target);
  comparisons += 2;
  return reply;
}
const main = preparedHome();
try {
  const { bun, rust } = await startPair(main);
  const baselines = new Map();
  for (const state of states) {
    state.setup(main.home);
    baselines.set(state.name, await compareRequests(bun.port, state, false));
    state.setup(main.home);
    assert.deepEqual(await compareRequests(rust.port, state, true), baselines.get(state.name), state.name + " with Bun running");
  }
  await main.stop(bun.child);
  for (const state of states) {
    state.setup(main.home);
    for (const [index, req] of state.requests.entries()) {
      const reply = await send(rust.port, req.target, { headers: req.headers, method: req.method });
      const where = state.name + " " + req.method + " " + req.target;
      if (req.kind === "fallback") {
        assert.equal(reply.status, 502, where + " offline status");
        assert.equal(reply.headers["x-mso-native-handler"], undefined, where + " offline marker");
        assert.equal(reply.headers["set-cookie"], undefined, where + " offline cookie");
      } else {
        assert.equal(reply.headers["x-mso-native-handler"], MARKER, where + " offline marker");
        assert.deepEqual(normalizeReply(reply), baselines.get(state.name)[index], where + " offline differs");
        if (req.method === "HEAD") assert.equal(reply.body, "", where + " offline HEAD body");
      }
      comparisons++;
    }
  }
  for (const [target, method, headers] of UNPORTED) {
    const reply = await send(rust.port, target, { method, headers });
    assert.equal(reply.status, 404, "unported " + method + " " + target);
    assert.equal(reply.headers["x-mso-native-handler"], undefined, "unported marker");
    assert.deepEqual(JSON.parse(reply.body), { error: "not_ported", path: new URL(target, "http://x").pathname, owner: "bun" });
    comparisons++;
  }
} finally { await main.close(); }
for (const [name, setting, filename] of [
  ["home memory override", "~/custom-memory.json", "custom-memory.json"],
  ["absolute memory override", "absolute", "absolute-memory.json"],
  ["empty override uses default", "", null],
]) {
  const f = preparedHome();
  try {
    const raw = JSON.stringify([{ id: "mem_a", text: "override", createdAt: 1 }]);
    const file = filename ? join(f.home, filename) : memoryFile(f.home);
    if (filename) { writeFileSync(file, raw, { mode: 0o600 }); chmodSync(file, 0o600); }
    else writeMemoryRaw(f.home, raw);
    const settings = { OS_MEMORY_STORE: setting === "absolute" ? file : setting };
    const { bun, rust } = await startPair(f, settings);
    const expected = await checkBoth(bun, rust, PATH, { headers: owner });
    assert.ok(expected.body.includes('"text":"override"'));
    rmSync(file, { force: true });
    const missing = await checkBoth(bun, rust, PATH, { headers: owner });
    assert.deepEqual(JSON.parse(missing.body), { memories: [] });
    console.log("override matched:", name);
  } finally { await f.close(); }
}
{
  const f = preparedHome();
  const parent = join(f.home, "new-owner-store");
  const custom = join(parent, "memory.json");
  try {
    const { bun, rust } = await startPair(f, { OS_MEMORY_STORE: custom });
    rmSync(parent, { recursive: true, force: true });
    const bunReply = await send(bun.port, PATH, { headers: owner });
    assert.equal(bunReply.status, 200); assert.deepEqual(JSON.parse(bunReply.body), { memories: [] });
    assert.equal(existsSync(parent), true, "Bun creates missing parent"); assert.equal(existsSync(custom), false);
    const bunMode = statSync(parent).mode & 0o777;
    const baseline = normalizeReply(bunReply);
    rmSync(parent, { recursive: true, force: true });
    const rustReply = await send(rust.port, PATH, { headers: owner });
    assert.equal(rustReply.status, 200); assert.equal(rustReply.headers["x-mso-native-handler"], MARKER);
    assert.deepEqual(normalizeReply(rustReply), baseline); assert.equal(existsSync(parent), true); assert.equal(existsSync(custom), false);
    assert.equal(statSync(parent).mode & 0o777, bunMode, "created parent mode");
    comparisons += 2;
    for (const [port, native] of [[bun.port, false], [rust.port, true]]) {
      rmSync(parent, { recursive: true, force: true });
      const reply = await send(port, PATH, { headers: viewer });
      assert.equal(reply.status, 401); assert.equal(reply.headers["x-mso-native-handler"], native ? MARKER : undefined);
      assert.equal(existsSync(parent), false, "unauthorized GET must not create parent");
      comparisons++;
    }
    console.log("missing parent creation matched");
  } finally { await f.close(); }
}
{
  const f = preparedHome();
  try {
    const { bun, rust } = await startPair(f, { OS_MEMORY_STORE: "relative-memory.json" });
    const baseline = normalizeReply(await send(bun.port, PATH, { headers: owner }));
    assert.equal(baseline.status, 500);
    assert.deepEqual(JSON.parse(baseline.body), { error: "Internal Server Error" });
    const reply = await send(rust.port, PATH, { headers: owner });
    assert.equal(reply.headers["x-mso-native-handler"], MARKER);
    assert.deepEqual(normalizeReply(reply), baseline);
    comparisons += 2;
    console.log("relative override rejects with framework 500");
  } finally { await f.close(); }
}
const unsafe = [
  ["group writable parent", home => {
    const dir = join(home, "memory-parent");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(join(dir, "memory.json"), JSON.stringify([{ id: "mem_a", text: "x", createdAt: 1 }]), { mode: 0o600 });
    chmodSync(join(dir, "memory.json"), 0o600); chmodSync(dir, 0o777);
    return { OS_MEMORY_STORE: join(dir, "memory.json") };
  }],
  ["symlinked parent", home => {
    const real = join(home, "memory-real");
    mkdirSync(real, { recursive: true, mode: 0o700 });
    writeFileSync(join(real, "memory.json"), JSON.stringify([{ id: "mem_a", text: "x", createdAt: 1 }]), { mode: 0o600 });
    chmodSync(join(real, "memory.json"), 0o600);
    symlinkSync("memory-real", join(home, "memory-link"));
    return { OS_MEMORY_STORE: join(home, "memory-link", "memory.json") };
  }],
];
for (const [name, setup] of unsafe) {
  const f = preparedHome();
  try {
    const { bun, rust } = await startPair(f, setup(f.home));
    const baseline = normalizeReply(await send(bun.port, PATH, { headers: owner }));
    assert.equal(baseline.status, 500);
    const reply = await send(rust.port, PATH, { headers: owner });
    assert.equal(reply.headers["x-mso-native-handler"], MARKER);
    assert.deepEqual(normalizeReply(reply), baseline);
    comparisons += 2;
    console.log("override matched:", name);
  } finally { await f.close(); }
}
{
  const f = preparedHome({ NEXT_PUBLIC_OS_DEMO: "1" });
  try {
    const { bun, rust } = await startPair(f);
    for (const headers of [owner, {}]) {
      const expected = normalizeReply(await send(bun.port, PATH, { headers }));
      assert.equal(expected.status, 401);
      const reply = await send(rust.port, PATH, { headers });
      assert.equal(reply.headers["x-mso-native-handler"], MARKER);
      assert.deepEqual(normalizeReply(reply), expected);
      comparisons++;
    }
    await f.stop(bun.child);
    const offline = normalizeReply(await send(rust.port, PATH, { headers: owner }));
    assert.equal(offline.status, 401);
    assert.deepEqual(JSON.parse(offline.body), { error: "Unauthorized" });
    comparisons++;
    console.log("demo mode matched with Bun running and stopped");
  } finally { await f.close(); }
}
{
  const f = preparedHome();
  try {
    resetMemory(f.home);
    const dead = await freePort();
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + dead });
    for (const headers of [{ Cookie: "session=bad.signature" }, alternateHost]) {
      const reply = await send(rust.port, PATH, { headers });
      assert.equal(reply.status, 502);
      assert.equal(reply.headers["x-mso-native-handler"], undefined);
      comparisons++;
    }
    const native = await send(rust.port, PATH, { headers: owner });
    assert.equal(normalizeReply(native).status, 200);
    assert.equal(native.headers["x-mso-native-handler"], MARKER);
    comparisons += 2;
    console.log("Bun absent fallback fails closed unmarked 502");
  } finally { await f.close(); }
}
console.log("owner memory differential checks passed:", comparisons, "comparisons");
