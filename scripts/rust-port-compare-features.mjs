#!/usr/bin/env node
// Only the registry index is requested. No feature code is loaded or executed.
import assert from "node:assert/strict";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SECRET, session } from "./lib/rust-port-shadow.mjs";
import { response, shadowHome, signed } from "./lib/rust-port-home.mjs";

const { home, start, stop, close } = shadowHome();
const root = join(home, "registry");
const settings = { MSO_FEATURES_DIR: "  " + root + "  " };
const route = "/api/v1/features";
const digest = "sha256-" + "a".repeat(64);
const anonymous = {}, viewer = signed(3), operator = signed(2), owner = signed(1);
const probes = [
  [anonymous, 401], [signed(4), 401], [{ Cookie: "__Host-session=" + session({ expires_at: 1 }) }, 401],
  [viewer, 200], [operator, 200], [owner, 200], [viewer, 200, "/"], [owner, 200, "?x=1"],
  [viewer, 200, "", "HEAD"], [anonymous, 401, "/", "HEAD"],
  [{ "Sec-Fetch-Site": "same-origin" }, 405, "", "POST"],
  [{ "Sec-Fetch-Site": "cross-site" }, 403, "", "POST"],
];
function install(id, overrides, kind) {
  const dir = join(root, id);
  mkdirSync(join(dir, "dist"), { recursive: true });
  const manifest = { schemaVersion: 1, id, title: "  Example  ", version: "1.2.3-rc.1",
    integrity: digest, entry: "entry", files: { entry: digest }, updatedAt: "2026-12-10T00:00:00Z", ...overrides };
  const file = join(dir, "manifest.json");
  if (kind === "link") symlinkSync(join(root, "ab/manifest.json"), file);
  else writeFileSync(file, kind === "broken" ? "{" : JSON.stringify(manifest));
  const marker = join(dir, "dist/entry");
  if (kind === "escape") symlinkSync(file, marker);
  else if (kind !== "missing") writeFileSync(marker, "");
}
async function check(port, [headers, status, suffix = "", method = "GET"]) {
  const r = await response(port, route + suffix, headers, method);
  assert.equal(r.status, status);
  if (method === "HEAD") assert.equal(r.body, "");
  if (status === 200 || status === 401) assert.equal(r.headers["cache-control"], "no-store, private");
  return r;
}
try {
  const bun = await start(true, settings);
  const empty = await check(bun.port, [owner, 200]);
  assert.deepEqual(JSON.parse(empty.body), { schemaVersion: 1, features: [] });
  install("z-app", {});
  install("ab", { minRole: "operator", defaultSize: { w: 321.5, h: 2000 } });
  install("a-b", { minRole: "viewer", description: "é".repeat(250), slug: "valid-id" });
  install("a1", { minRole: "owner" });
  install("bad-role", { minRole: "admin" });
  install("bad-entry", { entry: "../entry" });
  install("bad-map", { files: { entry: digest, constructor: digest } });
  install("bad-id", { id: "ab" });
  install("bad-size", { description: "x".repeat(65536) });
  for (const kind of ["missing", "link", "escape", "broken"]) install(kind, {}, kind);
  symlinkSync(join(root, "ab"), join(root, "linked"));
  const baseline = [];
  for (const probe of probes) baseline.push(await check(bun.port, probe));
  const ids = i => JSON.parse(baseline[i].body).features.map(f => f.id);
  assert.deepEqual(ids(3), ["a-b"]);
  assert.deepEqual(ids(4), ["a-b", "ab"]);
  assert.deepEqual(ids(5), ["a-b", "a1", "ab", "z-app"]);
  const demo = { ...settings, NEXT_PUBLIC_OS_DEMO: "1" };
  const preview = await start(true, demo);
  assert.deepEqual(await check(preview.port, [anonymous, 200]), empty);
  await stop(preview.child);
  console.log("Bun registry baseline:", baseline.length + 2);
  if (!process.argv.includes("--baseline")) {
    const origin = { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port };
    const fallback = await start(false, { ...settings, ...origin, OS_SESSION_SECRET: SECRET + "-different" });
    assert.deepEqual(await check(fallback.port, probes[3]), baseline[3]);
    const native = await start(false, { ...settings, ...origin });
    install("utf16", { description: "q".repeat(239) + "🌿" });
    assert.deepEqual(await check(native.port, probes[5]), await check(bun.port, probes[5]));
    install("utf16", { minRole: "invalid" });
    await stop(bun.child);
    assert.equal((await check(fallback.port, [viewer, 502])).handler, null);
    for (const [i, probe] of probes.entries()) {
      assert.deepEqual(await check(native.port, probe), { ...baseline[i], handler: "features" });
    }
    const defaults = await start(false, origin);
    const showcase = await start(false, { ...demo, ...origin });
    assert.deepEqual(await check(defaults.port, [owner, 200]), { ...empty, handler: "features" });
    assert.deepEqual(await check(showcase.port, [anonymous, 200]), { ...empty, handler: "features" });
    console.log("Native registry parity passed with Bun stopped. Fallback and offline refusal passed.");
  }
} finally {
  await close();
}
