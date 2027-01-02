#!/usr/bin/env node
// Differential Bun vs mso-server checks for GET /api/v1/camoufox/session.
// Disposable homes only: no real VNC password, session, credential or service.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome } from "./lib/rust-port-home.mjs";
import { SECRET, freePort, send } from "./lib/rust-port-shadow.mjs";
import { MARKER, OWNER_PARENT, PATH, invalidThenOwner, owner, sendRaw, wire } from "./lib/rust-port-camoufox-session.mjs";
import { UNPORTED, camoufoxStates } from "./lib/rust-port-camoufox-cases.mjs";
import { camoufoxEnvSuites } from "./lib/rust-port-camoufox-envs.mjs";
import { defaultPassword } from "./lib/rust-port-camoufox-files.mjs";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const states = camoufoxStates();
let comparisons = 0;

function preparedHome(env = {}) {
  const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...env });
  try { execFileSync("ln", ["-s", join(ROOT, "public"), join(f.home, "../public")]); } catch { /* already linked */ }
  return f;
}

async function startPair(f) {
  const bun = await f.start(true);
  const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
  return { bun, rust };
}

const dispatch = (port, req) =>
  req.rawLines ? sendRaw(port, req.target, req.rawLines, req.method) : send(port, req.target, { headers: req.headers, method: req.method });

async function exchange(port, req, { rust, secret = SECRET } = {}) {
  const before = Date.now();
  const reply = await dispatch(port, req);
  const after = Date.now();
  const where = `${req.target} ${req.method}`;
  const expectedMarker = rust ? (req.kind === "native" ? MARKER : undefined) : undefined;
  assert.equal(reply.headers["x-mso-native-handler"], expectedMarker, where + " marker");
  if (req.method === "HEAD") assert.equal(reply.body, "", where + " HEAD body");
  let normalized;
  try {
    normalized = wire(reply, {
      headers: req.headers,
      secret: req.secret ?? secret,
      parent: req.parent,
      before,
      after,
    });
  } catch (error) {
    error.message += ` (${where} status=${reply.status} headers=${JSON.stringify(req.headers)})`;
    throw error;
  }
  comparisons++;
  return normalized;
}

function checkFallbackOffline(reply, where) {
  assert.equal(reply.status, 502, where + " offline status");
  assert.equal(reply.headers["x-mso-native-handler"], undefined, where + " offline marker");
  assert.equal(reply.headers["set-cookie"], undefined, where + " offline cookie");
  comparisons++;
}

const main = preparedHome();
try {
  const { bun, rust } = await startPair(main);
  const baselines = new Map();
  for (const state of states) {
    state.setup(main.home);
    const expected = [];
    for (const req of state.requests) expected.push(await exchange(bun.port, req, { rust: false }));
    baselines.set(state.name, expected);
    state.setup(main.home);
    for (const [index, req] of state.requests.entries()) {
      const actual = await exchange(rust.port, req, { rust: true });
      assert.equal(actual, expected[index], state.name + " with Bun running: " + req.method + " " + req.target);
    }
    console.log("matched with Bun running:", state.name);
  }
  await main.stop(bun.child);
  for (const state of states) {
    state.setup(main.home);
    for (const [index, req] of state.requests.entries()) {
      const where = state.name + " " + req.method + " " + req.target;
      const before = Date.now();
      const reply = await dispatch(rust.port, req);
      const after = Date.now();
      if (req.kind === "fallback") {
        checkFallbackOffline(reply, where);
      } else {
        assert.equal(reply.headers["x-mso-native-handler"], MARKER, where + " offline marker");
        if (req.method === "HEAD") assert.equal(reply.body, "", where + " offline HEAD body");
        const actual = wire(reply, {
          headers: req.headers, secret: req.secret ?? SECRET, parent: req.parent, before, after,
        });
        assert.equal(actual, baselines.get(state.name)[index], where + " offline differs");
        comparisons++;
      }
    }
    console.log("matched with Bun stopped:", state.name);
  }
  for (const [target, method, headers] of UNPORTED) {
    const reply = await send(rust.port, target, { method, headers });
    assert.equal(reply.status, 404, "unported " + method + " " + target);
    assert.equal(reply.headers["x-mso-native-handler"], undefined, "unported marker");
    assert.deepEqual(JSON.parse(reply.body), {
      error: "not_ported", path: new URL(target, "http://x").pathname, owner: "bun",
    });
    comparisons++;
  }
} finally {
  await main.close();
}

async function runSuite({ name, env, setup, settings, tests }) {
  const f = preparedHome(env);
  try {
    if (setup) setup(f.home);
    const options = typeof settings === "function" ? settings(f.home) : (settings ?? {});
    const bun = await f.start(true, options);
    const rust = await f.start(false, { ...options, MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
    const baselines = [];
    const makeRequest = (test) => ({
      target: PATH, method: "GET", headers: {}, kind: "native", parent: OWNER_PARENT, ...test,
    });
    for (const test of tests) baselines.push(await exchange(bun.port, makeRequest(test), { rust: false }));
    for (const [index, test] of tests.entries()) {
      const req = makeRequest(test);
      const actual = await exchange(rust.port, req, { rust: true });
      assert.equal(actual, baselines[index], name + " with Bun running: " + req.method + " " + req.target);
    }
    await f.stop(bun.child);
    for (const [index, test] of tests.entries()) {
      const req = makeRequest(test);
      const where = name + " " + req.method + " " + req.target;
      const before = Date.now();
      const reply = await dispatch(rust.port, req);
      const after = Date.now();
      if (req.kind === "fallback") {
        checkFallbackOffline(reply, where);
      } else {
        assert.equal(reply.headers["x-mso-native-handler"], MARKER, where + " offline marker");
        if (req.method === "HEAD") assert.equal(reply.body, "", where + " offline HEAD body");
        const actual = wire(reply, {
          headers: req.headers, secret: req.secret ?? SECRET, parent: req.parent, before, after,
        });
        assert.equal(actual, baselines[index], where + " offline differs");
        comparisons++;
      }
    }
    console.log("environment variant matched:", name);
  } finally {
    await f.close();
  }
}

for (const suite of camoufoxEnvSuites()) await runSuite(suite);

// Bun absent: uncertain authority fails closed unmarked 502, native still answers.
{
  const f = preparedHome();
  try {
    defaultPassword(f.home);
    const dead = await freePort();
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + dead });
    for (const headers of [
      { Cookie: "session=bad.signature" },
      { ...owner, Host: "other.test" },
      invalidThenOwner,
    ]) {
      const reply = await send(rust.port, PATH, { headers });
      assert.equal(reply.status, 502);
      assert.equal(reply.headers["x-mso-native-handler"], undefined);
      assert.equal(reply.headers["set-cookie"], undefined);
      comparisons++;
    }
    const before = Date.now();
    const native = await send(rust.port, PATH, { headers: owner });
    const after = Date.now();
    assert.equal(native.headers["x-mso-native-handler"], MARKER);
    assert.equal(native.status, 200);
    wire(native, { headers: owner, parent: OWNER_PARENT, before, after });
    comparisons += 2;
    console.log("Bun absent fallback fails closed unmarked 502");
  } finally {
    await f.close();
  }
}

console.log("camoufox session differential checks passed:", comparisons, "comparisons");
