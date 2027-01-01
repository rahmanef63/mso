#!/usr/bin/env node
// The real Bun router in a disposable home. Never send a live provider request.
// Native successful snapshots and TTLs use the shared Rust and Bun fixtures.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, device, freePort, ready, send, session } from "./lib/rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const bin = name => join(root, "rust-shell/target/debug", name);
const scratch = mkdtempSync(join(tmpdir(), "mso-apps-"));
const home = join(scratch, "home");
const preload = join(scratch, "fixture.mjs");
const ledger = join(scratch, "catalog-reads");
const apps = "/api/v1/apps", catalog = "/api/v1/app-catalog";
const results = [];
const children = [];
const env = { PATH: process.env.PATH, HOME: home, NODE_ENV: "production",
  OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_SESSION_SECRET: SECRET };
function launch(command, args, settings) {
  const child = spawn(command, args, { cwd: scratch, env: { ...env, ...settings }, stdio: "ignore" });
  children.push(child);
  return child;
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "exit");
  child.kill("SIGTERM");
  await closed;
}
const reads = () => readFileSync(ledger, "utf8");
const signed = id => ({ Cookie: "__Host-session=" + session({ device_id: device(id) }) });
const identities = [
  ["anonymous", {}, 401], ["revoked", signed(4), 401],
  ["expired", { Cookie: "session=" + session({ expires_at: 1 }) }, 401],
  ["viewer", signed(3), 403], ["operator", signed(2), 403], ["owner", signed(1), 200],
];
async function snapshot(port, target, headers, method = "GET") {
  const r = await send(port, target, { headers, method });
  const fields = ["cache-control", "content-type", "x-content-type-options", "allow"];
  return { status: r.status, body: r.body, headers: Object.fromEntries(fields.map(k => [k, r.headers[k] ?? null])),
    handler: r.headers["x-mso-native-handler"] ?? null };
}
async function startBun(mode) {
  // No pass-through to fetch, including on a bad URL or unexpected options.
  writeFileSync(preload, `
    import { appendFileSync } from "node:fs";
    globalThis.fetch = async (url, init) => {
      const valid = url === "https://manef.dev/catalog/v1.json" && init?.redirect === "error"
        && init.credentials === "omit" && init.cache === "no-store"
        && init.headers?.Accept === "application/json" && Object.keys(init.headers).length === 1;
      appendFileSync(${JSON.stringify(ledger)}, valid ? "1" : "!");
      if (!valid || ${mode === "offline"}) throw Error("offline");
      return Response.json({ schema: "urn:manef:app-catalog:v1", schemaVersion: 1,
        entries: [{ kind: "managed", id: "hermes" }] });
    };
  `);
  const port = await freePort();
  const child = launch("bun", ["--preload", preload, join(root, "scripts/server.mjs"),
    "--hostname", "127.0.0.1", "--port", String(port)]);
  await ready(port, "/api/health");
  return { child, port };
}

try {
  symlinkSync(join(root, "app"), join(scratch, "app"), "dir");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  writeFileSync(ledger, "");
  const bun = await startBun("valid");
  const remote = { status: "remote", entries: [{ kind: "managed", id: "hermes" }] };
  async function checkCatalog(port, identity, status, body, expectedReads, method = "GET") {
    const [name, headers] = identity;
    const reply = await snapshot(port, catalog + "?category=all", headers, method);
    assert.equal(reply.status, status, name);
    assert.equal(reply.headers["cache-control"], "no-store, private");
    assert.equal(reply.headers["content-type"], "application/json");
    assert.equal(reply.body, method === "HEAD" ? "" : JSON.stringify(body));
    assert.equal(reads(), "1".repeat(expectedReads), "unexpected upstream fetch");
    results.push({ route: catalog, method, name, ...reply, expectedReads });
  }
  for (const identity of identities) {
    const status = identity[2];
    await checkCatalog(bun.port, identity, status, status === 200 ? remote :
      { error: status === 401 ? "unauthorized" : "owner_required" }, status === 200 ? 1 : 0);
  }
  await checkCatalog(bun.port, identities[3], 403, { error: "owner_required" }, 1);
  await checkCatalog(bun.port, identities[5], 200, remote, 1);
  await checkCatalog(bun.port, identities[5], 200, remote, 1, "HEAD");
  // Compare denied reads and method handling before stopping Bun. The owner
  // success path is exercised through the injected loader, never a public URL.
  const probes = identities.slice(0, 5).map(([name, headers, status]) =>
    [name, headers, status, "GET", catalog + "?category=all"]);
  probes.push(["viewer HEAD", signed(3), 403, "HEAD", catalog],
    ["viewer slash", signed(3), 403, "GET", catalog + "/"],
    ["anonymous slash", {}, 401, "GET", catalog + "/"],
    ["method", { "Sec-Fetch-Site": "same-origin" }, 405, "POST", catalog],
    ["cross-site", { "Sec-Fetch-Site": "cross-site" }, 403, "POST", catalog]);
  const protectedReads = [];
  for (const [name, headers, status, method, target] of probes) {
    const reply = await snapshot(bun.port, target, headers, method);
    assert.equal(reply.status, status, name);
    protectedReads.push({ name, target, method, reply });
  }
  assert.equal(reads(), "1");
  const variants = identities.map(([name, headers, status]) =>
    [name, headers, status === 401 ? 401 : 200, "GET", apps]);
  variants.push(["query", signed(1), 200, "GET", apps + "?all=true"],
    ["viewer HEAD", signed(3), 200, "HEAD", apps],
    ["anonymous HEAD", {}, 401, "HEAD", apps],
    ["owner slash", signed(1), 200, "GET", apps + "/"],
    ["viewer slash", signed(3), 401, "GET", apps + "/"],
    ["unsupported", { "Sec-Fetch-Site": "same-origin" }, 405, "POST", apps],
    ["cross-site", { "Sec-Fetch-Site": "cross-site" }, 403, "POST", apps]);
  const baseline = [];
  for (const [name, headers, status, method, target] of variants) {
    const reply = await snapshot(bun.port, target, headers, method);
    assert.equal(reply.status, status, name);
    if (method === "HEAD") assert.equal(reply.body, "");
    else if (status === 200 || status === 401) assert.deepEqual(JSON.parse(reply.body),
      status === 200 ? [] : { error: "unauthorized" });
    baseline.push({ name, target, method, reply });
  }
  await stop(bun.child);
  const offline = await startBun("offline");
  await checkCatalog(offline.port, identities[5], 200, { status: "unavailable", entries: [] }, 2);
  // An undecidable session must go back to Bun. The native marker must be absent.
  let fallback, ownerFallback;
  if (!process.argv.includes("--baseline")) {
    const port = await freePort();
    const proxy = launch(bin("mso-server"), [], { MSO_SERVER_PORT: String(port),
      MSO_BUN_ORIGIN: "http://127.0.0.1:" + offline.port, OS_SESSION_SECRET: SECRET + "-different" });
    await ready(port, "/api/health");
    fallback = await snapshot(port, apps, signed(1));
    assert.deepEqual(fallback, baseline.find(r => r.name === "owner").reply);
    ownerFallback = await snapshot(port, catalog + "?category=all", signed(1));
    const { status, body, headers, handler } = results.at(-1);
    assert.deepEqual(ownerFallback, { status, body, headers, handler });
    assert.equal(reads(), "111");
    await stop(proxy);
  }
  await stop(offline.child);
  if (!process.argv.includes("--baseline")) {
    const port = await freePort();
    launch(bin("mso-server"), [], { MSO_SERVER_PORT: String(port), MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port });
    await ready(port, "/api/health");
    for (const [i, row] of baseline.entries()) {
      const actual = await snapshot(port, row.target, variants[i][1], row.method);
      assert.equal(actual.handler, "apps", row.name);
      assert.deepEqual({ ...actual, handler: null }, row.reply, row.name);
      row.actual = actual;
    }
    for (const [i, row] of protectedReads.entries()) {
      const actual = await snapshot(port, row.target, probes[i][1], row.method);
      assert.equal(actual.handler, "app-catalog", row.name);
      assert.deepEqual({ ...actual, handler: null }, row.reply, row.name);
      row.actual = actual;
    }
    const unported = await snapshot(port, catalog + "/extra", signed(1));
    assert.equal(unported.status, 404);
    assert.equal(JSON.parse(unported.body).error, "not_ported");
  }
  console.log(JSON.stringify({ catalog: results, protectedReads, ownerFallback, apps: baseline, fallback }, null, 2));
} finally {
  await Promise.all(children.map(stop));
  rmSync(scratch, { recursive: true, force: true });
}
