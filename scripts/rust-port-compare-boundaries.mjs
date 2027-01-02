#!/usr/bin/env node
// Exercise only the non-dispatching protocol methods and protected tool listing.
// Adjacent methods are probed exclusively on the development listener.
import assert from "node:assert/strict";
import { symlinkSync, writeFileSync, readFileSync, renameSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { send, session, device } from "./lib/rust-port-shadow.mjs";

const baseline = process.argv.includes("--baseline");
const a2a = "/a2a/v1", mcp = "/mcp", editor = "/api/v1/editor/exec";
const owner = signed(1), viewerHost = "camoufox.example.com";
const cross = { "Sec-Fetch-Site": "cross-site", Origin: "https://other.test" };
const nonces = new Set(), totals = { a2a_get: 0, mcp_delete: 0, editor_tools: 0 };
let unported = 0, failedClosed = 0, hits = 0;
const root = fileURLToPath(new URL("../", import.meta.url));

function cases(settings) {
  const demo = settings.NEXT_PUBLIC_OS_DEMO === "1";
  const on = settings.OS_MCP_ENABLED === "1" && !demo;
  const probes = [];
  for (const suffix of ["", "/?test=1"]) {
    const user = demo ? 401 : 200;
    probes.push([editor + suffix, "GET", owner, user], [editor + suffix, "HEAD", owner, user],
      [editor + suffix, "GET", signed(2), 401], [editor + suffix, "GET", signed(3), 401],
      [editor + suffix, "HEAD", {}, 401]);
    for (const headers of [{}, { ...owner, ...cross, Accept: "TEXT/HTML" },
      { Host: "localhost:4005", RSC: "1" }, { Host: "127.0.0.1:4010", "Next-Router-Prefetch": "1" },
      { Host: "[::1]:4005", "Next-Router-State-Tree": "[]" },
      { ...signed(3), Authorization: "Bearer fixture", "X-Forwarded-Host": "localhost",
        "Mcp-Session-Id": "fixture", "X-Forwarded-Proto": "https", Origin: "null" }]) {
      probes.push([a2a + suffix, "GET", headers, 405], [a2a + suffix, "HEAD", headers, 405],
        [mcp + suffix, "DELETE", headers, on ? 405 : 404]);
    }
  }
  const viewer = { Host: viewerHost, ...owner };
  probes.push([a2a + "/", "GET", viewer, 404], [mcp, "DELETE", viewer, 404], [editor, "GET", viewer, 404],
    [a2a + "/", "GET", { RSC: "0", Accept: "application/json" }, 405],
    [mcp + "/", "DELETE", { ...cross, "Content-Length": "2" }, on ? 405 : 404, "{}"],
    [mcp + "?session=fixture", "DELETE", { Origin: "invalid", "X-Forwarded-Proto": "invalid" }, on ? 405 : 404],
    [editor, "OPTIONS", {}, 405], [editor, "PATCH", cross, 403], [editor, "PUT", owner, 405]);
  const cookie = fields => ({ Cookie: "__Host-session=" + session(fields) });
  for (const headers of [{}, signed(4), signed(9), cookie({ expires_at: 1 }), cookie({ issued_at: 999 }),
    cookie({ cookie_epoch: "old-epoch-00000000" }), cookie({ cookie_scope: "domain:example.com" }),
    { Cookie: "session=malformed" }, { Cookie: "session=" + session() + "; " + signed(3).Cookie }]) {
    probes.push([editor, "GET", headers, 401]);
  }
  for (const headers of [{ ...owner, ...cross }, { Cookie: "session=" + session() },
    { Cookie: "__Host-session=bad; " + owner.Cookie }]) {
    probes.push([editor + "?list=1", "GET", headers, demo ? 401 : 200]);
  }
  return probes;
}

async function probe(port, [target, method, headers, status, body], native) {
  const r = await send(port, target, { headers, method, body });
  const label = method + " " + target;
  const { date, connection, "keep-alive": keep, "content-length": length, "transfer-encoding": transfer,
    "x-mso-native-handler": marker, ...policy } = r.headers;
  const kind = target.startsWith(a2a) ? "a2a_get" : target.startsWith(mcp) ? "mcp_delete" : "editor_tools";
  assert.equal(marker, native ? kind : undefined, label);
  assert.equal(r.status, status, label);
  assert.equal(policy["x-content-type-options"], "nosniff");
  assert.equal(policy["set-cookie"], undefined);
  if (method === "HEAD") assert.equal(r.body, "");
  else if (headers.Host === viewerHost) assert.equal(r.body, "Not Found");
  else if (status === 403) assert.equal(JSON.parse(r.body).error, "cross_origin_blocked");
  else if (kind === "mcp_delete") {
    assert.equal(r.body, status === 405 ? "" : "Not Found");
    assert.equal(policy.allow, status === 405 ? "POST, GET" : undefined);
  } else if (kind === "a2a_get") {
    assert.equal(r.body, '{"error":"method_not_allowed"}');
    assert.equal(policy.allow, "POST");
  } else if (status === 401) assert.equal(r.body, '{"error":"unauthorized"}');
  else if (status === 405) assert.equal(policy.allow, "GET, HEAD, POST");
  else assert.equal(JSON.parse(r.body).tools.length, 32);
  const csp = policy["content-security-policy"];
  assert.equal(Boolean(csp), headers.Host !== viewerHost && kind !== "editor_tools" && target.split("?")[0].endsWith("/"), label);
  if (csp) {
    const nonce = csp.match(/'nonce-([^']+)'/)[1];
    assert.match(Buffer.from(nonce, "base64").toString(), /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/);
    assert.ok(!nonces.has(nonce));
    nonces.add(nonce);
    policy["content-security-policy"] = csp.replace(nonce, "<nonce>");
  }
  if (native || baseline) totals[kind]++;
  return [r.status, r.body, policy];
}

for (const settings of [{ OS_MCP_ENABLED: "1" }, {}, { OS_MCP_ENABLED: "true", MSO_DEV: "1" },
  { OS_MCP_ENABLED: "1", NEXT_PUBLIC_OS_DEMO: "1" }, { OS_MCP_ENABLED: "1", NODE_ENV: "development" }]) {
  const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", ...settings });
  try {
    symlinkSync(join(root, "public"), join(f.home, "../public"), "dir");
    const bun = await f.start(true, { OS_AUDIT_LOG: join(f.home, "events") });
    const before = snapshot(f.home);
    const tests = cases(settings), expected = [];
    for (const t of tests) expected.push(await probe(bun.port, t, false));
    await f.stop(bun.child);
    assert.deepEqual(snapshot(f.home), before, "Bun mutated synthetic state");
    if (baseline) continue;
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
    assert.notEqual(rust.port, bun.port);
    for (const [i, t] of tests.entries()) {
      assert.deepEqual(await probe(rust.port, t, true), expected[i], t[1] + " " + t[0] + " #" + i);
    }
    for (const [path, method] of [[mcp, "GET"], [mcp, "HEAD"], [mcp, "OPTIONS"], [mcp, "POST"],
      [mcp + "/extra", "DELETE"], [editor, "POST"], [editor + "/", "POST"], [editor + "/extra", "GET"],
      [a2a, "POST"], [a2a + "/", "POST"], [a2a, "OPTIONS"], [a2a + "/extra", "GET"]]) {
      const r = await send(rust.port, path, { method });
      assert.equal(r.status, 404);
      if (method !== "HEAD") assert.equal(JSON.parse(r.body).error, "not_ported");
      assert.equal(r.headers["x-mso-native-handler"], undefined);
      unported++;
    }
    await f.stop(rust.child);
    assert.deepEqual(snapshot(f.home), before, "Rust mutated synthetic state");
  } finally { await f.close(); }
}

if (!baseline) {
  const f = shadowHome();
  const trap = createServer((_, res) => { hits++; res.writeHead(200); res.end(); });
  try {
    await new Promise(resolve => trap.listen(0, "127.0.0.1", resolve));
    const rust = await f.start(false, { MSO_BUN_ORIGIN: "http://127.0.0.1:" + trap.address().port,
      NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE: "{id}.apps.example.test" });
    for (const [path, method] of [[a2a, "GET"], [mcp, "DELETE"], [editor, "GET"]]) {
      const denied = await send(rust.port, path, { method, headers: { ...owner, Host: "hermes.apps.example.test" } });
      assert.equal(denied.status, 502);
      assert.equal(denied.headers["x-mso-native-handler"], undefined);
      failedClosed++;
    }
    const store = join(f.home, ".mso/auth-devices.json");
    const data = JSON.parse(readFileSync(store, "utf8"));
    async function check(status, headers = owner) {
      const before = snapshot(f.home);
      const r = await send(rust.port, editor, { headers });
      assert.equal(r.status, status);
      if (status === 502) {
        assert.equal(r.headers["x-mso-native-handler"], undefined);
        assert.equal(r.body, "");
        failedClosed++;
      } else assert.equal(r.headers["x-mso-native-handler"], "editor_tools");
      assert.deepEqual(snapshot(f.home), before);
    }
    await check(200);
    await check(502, { ...owner, Host: "alternate.test" });
    await check(502, { Cookie: "session=" + session({}, "different-fixture-secret".repeat(2)) });
    data.approved[device(1)].role = "operator";
    writeFileSync(store, JSON.stringify(data));
    await check(401);
    data.approved[device(1)].role = "owner";
    data.approved[device(1)].sessionsRevokedAt = Date.now() + 10000;
    writeFileSync(store, JSON.stringify(data));
    await check(401);
    delete data.sessionPolicy;
    writeFileSync(store, JSON.stringify(data));
    await check(502);
    writeFileSync(store, "{");
    await check(502);
    renameSync(store, store + ".saved");
    await check(502);
    symlinkSync(store + ".saved", store);
    await check(502);
    assert.equal(hits, 0);
  } finally { trap.close(); await f.close(); }
}
console.log(baseline ? "Bun baseline" : "Matched offline", totals, { unported, failedClosed, hits, nonces: nonces.size });
