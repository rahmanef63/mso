#!/usr/bin/env node
// Differential Bun vs mso-server checks for GET /api/v1/agent-profiles.
// Disposable homes only: no real credentials, stores, profiles or upstream services.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, closeSync, constants, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome } from "./lib/rust-port-home.mjs";
import { device, freePort, send } from "./lib/rust-port-shadow.mjs";
import { MARKER, PATH, UNPORTED, agentProfileStates, normalizeReply, owner, profileStore, writeProfileRaw } from "./lib/rust-port-agent-profiles.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const states = agentProfileStates();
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
function ensureStoreDir(home) {
  mkdirSync(join(home, ".mso/agent-profiles"), { recursive: true, mode: 0o700 });
  chmodSync(join(home, ".mso/agent-profiles"), 0o700);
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

const main = preparedHome();
try {
  const { bun, rust } = await startPair(main);
  const baselines = new Map();
  for (const state of states) {
    state.setup(main.home);
    baselines.set(state.name, await compareRequests(bun.port, state, false));
    state.setup(main.home);
    assert.deepEqual(await compareRequests(rust.port, state, true), baselines.get(state.name), state.name + " with Bun running");
    console.log("matched with Bun running:", state.name);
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
    console.log("matched with Bun stopped:", state.name);
  }
  for (const [target, method, headers] of UNPORTED) {
    const reply = await send(rust.port, target, { method, headers });
    assert.equal(reply.status, 404, "unported " + method + " " + target);
    assert.equal(reply.headers["x-mso-native-handler"], undefined, "unported marker");
    assert.deepEqual(JSON.parse(reply.body), { error: "not_ported", path: new URL(target, "http://x").pathname, owner: "bun" });
    comparisons++;
  }
} finally { await main.close(); }

for (const [name, setting, filename] of [["home config override", "~/custom-config.json", "custom-config.json"],
  ["absolute config override", "absolute", "absolute-config.json"]]) {
  const f = preparedHome();
  try {
    const file = join(f.home, filename);
    writeFileSync(file, JSON.stringify({ provider: "mistral", model: "custom-model" }), { mode: 0o600 }); chmodSync(file, 0o600);
    const settings = { OS_CONFIG_STORE: setting === "absolute" ? file : setting };
    const { bun, rust } = await startPair(f, settings);
    const expected = normalizeReply(await send(bun.port, PATH, { headers: owner }));
    assert.equal(expected.status, 200);
    assert.ok(expected.body.includes('"selectedModel":{"provider":"mistral","model":"custom-model"}'));
    assert.deepEqual(normalizeReply(await send(rust.port, PATH, { headers: owner })), expected);
    rmSync(file, { force: true });
    const missing = normalizeReply(await send(bun.port, PATH, { headers: owner }));
    assert.ok(missing.body.includes('"selectedModel":{"provider":"anthropic","model":"claude-opus-4-8"}'));
    assert.deepEqual(normalizeReply(await send(rust.port, PATH, { headers: owner })), missing);
    comparisons += 4;
    console.log("config override matched:", name);
  } finally { await f.close(); }
}

for (const [name, setting] of [["home profiles override", "~/custom-profiles"], ["absolute profiles override", "absolute"]]) {
  const f = preparedHome();
  try {
    const root = join(f.home, "custom-profiles");
    writeProfileRaw(f.home, JSON.stringify(profileStore()), { dir: root });
    const settings = { OS_AGENT_PROFILES_DIR: setting === "absolute" ? root : setting };
    const { bun, rust } = await startPair(f, settings);
    const expected = normalizeReply(await send(bun.port, PATH, { headers: owner }));
    assert.equal(expected.status, 200);
    assert.ok(expected.body.includes('"id":"profile_00000000-0000-4000-8000-000000000001"'));
    assert.deepEqual(normalizeReply(await send(rust.port, PATH, { headers: owner })), expected);
    comparisons += 2;
    console.log("profiles override matched:", name);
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
    assert.deepEqual(JSON.parse(offline.body), { error: "unauthorized" });
    comparisons++;
    console.log("demo mode matched with Bun running and stopped");
  } finally { await f.close(); }
}

{
  const f = preparedHome();
  try {
    ensureStoreDir(f.home);
    const dead = await freePort();
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + dead });
    for (const headers of [{ Cookie: "session=bad.signature" }, { ...owner, Host: "other.test" }]) {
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

{
  const f = preparedHome();
  const fifo = join(f.home, "config.fifo");
  const store = join(f.home, ".mso/auth-devices.json");
  const original = readFileSync(store, "utf8");
  const atomicWrite = (file, text) => {
    writeFileSync(file + ".new", text, { mode: 0o600 }); chmodSync(file + ".new", 0o600); renameSync(file + ".new", file);
  };
  const openWriter = async () => {
    const deadline = Date.now() + 5000;
    for (;;) {
      try { return openSync(fifo, constants.O_WRONLY | constants.O_NONBLOCK); }
      catch (error) { if (error.code !== "ENXIO" || Date.now() > deadline) throw error; await new Promise(r => setTimeout(r, 10)); }
    }
  };
  try {
    ensureStoreDir(f.home);
    const settings = { OS_CONFIG_STORE: fifo };
    let pair = await startPair(f, settings);
    for (const [name, mutate] of [
      ["revoked during read", data => { data.approved[device(1)].sessionsRevokedAt = Date.now() + 10_000; }],
      ["epoch rotated during read", data => { data.sessionPolicy = { ...data.sessionPolicy, epoch: "rotated-epoch-0000" }; }],
    ]) {
      const run = async (port, native) => {
        atomicWrite(store, original);
        rmSync(fifo, { force: true }); execFileSync("mkfifo", [fifo]); chmodSync(fifo, 0o600);
        const pending = send(port, PATH, { headers: owner });
        const fd = await openWriter();
        const data = JSON.parse(original); mutate(data); atomicWrite(store, JSON.stringify(data));
        writeSync(fd, JSON.stringify({ provider: "openai", model: "exact-model" })); closeSync(fd);
        const reply = await pending;
        assert.equal(reply.status, 403, name + " status");
        assert.equal(JSON.parse(reply.body).error, "profile_owner_session_revoked", name + " error");
        assert.equal(reply.headers["x-mso-native-handler"], native ? MARKER : undefined, name + " marker");
        return normalizeReply(reply);
      };
      const baseline = await run(pair.bun.port, false);
      assert.deepEqual(await run(pair.rust.port, true), baseline, name + " with Bun running");
      comparisons += 2;
      await f.stop(pair.bun.child);
      assert.deepEqual(await run(pair.rust.port, true), baseline, name + " with Bun stopped");
      comparisons++;
      console.log("live owner recheck matched:", name);
      if (name === "revoked during read") pair = { ...pair, bun: await f.start(true, settings) };
    }
  } finally { await f.close(); }
}

console.log("agent profiles differential checks passed:", comparisons, "comparisons");
