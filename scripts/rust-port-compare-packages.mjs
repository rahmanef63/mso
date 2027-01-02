#!/usr/bin/env node
// The throwaway home, frozen clock and five command doubles are shared by both ports.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withPair, path } from "./lib/rust-port-package-home.mjs";
import { signed, response, shadowHome } from "./lib/rust-port-home.mjs";
import { device, session, SECRET } from "./lib/rust-port-shadow.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";

const preload = `
import { existsSync, readFileSync } from "node:fs";
const Native = Date, start = Date.now();
const now = () => start + (existsSync("elapsed") ? Number(readFileSync("elapsed", "utf8")) : 0);
globalThis.Date = class extends Native {
  constructor(...args) { super(...(args.length ? args : [now()])); }
  static now() { return now(); }
};`;
const rows = {
  apt: ["Listing...\npkg/stable 2 all [upgradable from: 1]\nplain/stable 3 amd64\n", 0],
  dnf: ["Last metadata expiration check: 2\npkg.x86_64 3 updates\nObsoleting Packages\nold.x 1\n", 100],
  yum: ["pkg.with.dot.i686 3 updates\n", 100],
  pacman: ["pkg 1 -> 3\n", 1],
  zypper: ["S | Repository | Name | Current | Available | Arch\nv | Main | pkg | 1 | 3 | all\n", 100],
};
const viewer = signed(3), owner = signed(1), operator = signed(2);
let comparisons = 0;
function compare({ bun, rust }) {
  return async (headers, status = 200, suffix = "", method = "GET") => {
    const call = port => response(port, path + suffix, headers, method);
    const expected = await call(bun);
    const actual = await call(rust);
    assert.equal(expected.status, status);
    assert.equal(expected.handler, null);
    assert.equal(actual.handler, "packages");
    assert.deepEqual({ ...actual, handler: null }, expected);
    comparisons++;
    return actual.body ? JSON.parse(actual.body) : null;
  };
}

for (const [manager, [raw, accepted]] of Object.entries(rows)) {
  await withPair(manager, async f => {
    const check = compare(f);
    const before = snapshot(f.home);
    f.program(raw, accepted);
    const success = await check(viewer, 200, "?ignore=1");
    assert.equal(success.manager, manager);
    assert.equal(success.updates[0].candidate, manager === "apt" ? "2" : "3");
    assert.ok(success.available && !success.truncated && Date.parse(success.checkedAt));
    await check(owner, 200, "", "HEAD");
    f.program("malformed\n");
    assert.deepEqual((await check(viewer)).updates, []);
    f.program("", 7, "  " + "e".repeat(400) + "  ");
    assert.equal((await check(viewer)).diagnostic.length, 320);
    f.program("", 7, "e".repeat(319) + "🌱");
    assert.equal((await check(owner)).diagnostic.length, 320);
    f.program("", 9);
    assert.equal((await check(viewer)).available, false);
    f.program(raw.repeat(251));
    if (manager !== "dnf") {
      const full = await check(viewer);
      assert.ok(full.truncated && full.updates.length === 250);
    }
    f.program("x".repeat(1024 * 1024 + 1));
    assert.equal((await check(operator)).diagnostic, "stdout maxBuffer length exceeded");
    chmodSync(f.bin, 0o600);
    assert.ok((await check(operator)).diagnostic.includes("EACCES"));
    renameSync(f.bin, f.bin + ".disabled");
    assert.ok((await check(operator)).diagnostic.includes("ENOENT"));
    assert.deepEqual(snapshot(f.home), before);
  }, { preload });
}
console.log("Manager comparisons", comparisons);

await withPair("apt", async f => {
  const check = compare(f);
  await check({}, 401);
  await check(signed(4), 401);
  await check({ Cookie: "__Host-session=" + session({ expires_at: 1 }) }, 401);
  await check({ Authorization: "Bearer fake", "X-MSO-Native-Authorized": path }, 401);
  await check({ "Sec-Fetch-Site": "same-origin" }, 405, "", "POST");
  await check({ "Sec-Fetch-Site": "cross-site" }, 403, "", "POST");
  await check(viewer, 401, "/");
  assert.equal(f.count(), 0);
  await check(owner, 200, "/");
  await check({ Cookie: "__Host-session=invalid; " + owner.Cookie }, 200);
  await check({ Cookie: "session=" + encodeURIComponent(owner.Cookie.split("=")[1]) });
  const initial = f.count();
  const before = snapshot(f.home);
  const get = (port, headers = viewer) => response(port, path, headers, "GET");
  for (let i = 0; i < 9; i++) assert.equal((await get(i % 2 ? f.bun : f.rust)).status, 200);
  const race = await Promise.all(Array.from({length: 20}, (_, i) => get(i % 2 ? f.bun : f.rust)));
  assert.equal(race.filter(r => r.status === 200).length, 1);
  assert.equal(race.filter(r => r.status === 429).length, 19);
  assert.equal(f.count(), initial + 10);
  await check({ ...viewer, "X-MSO-Actor": device(2), "X-MSO-Quota": "allow" }, 429);
  await check(operator);
  const tick = elapsed => writeFileSync(join(f.home, "../elapsed"), String(elapsed));
  tick(60000);
  await check(viewer, 429);
  tick(60001);
  await check(viewer, 200);
  assert.equal(f.count(), initial + 14);
  assert.deepEqual(snapshot(f.home), before);
  const store = join(f.home, ".mso/auth-devices.json");
  const devices = JSON.parse(readFileSync(store, "utf8"));
  devices.approved[device(3)].sessionsRevokedAt = 4102444800000;
  writeFileSync(store, JSON.stringify(devices));
  await check(viewer, 401);
  assert.equal(f.count(), initial + 14);
  console.log("Shared last slot 1/20, no duplicate probes, inclusive expiry and revocation passed");
}, { preload });
await withPair("apt", async f => {
  await compare(f)(owner, 401);
  assert.equal(f.count(), 0);
}, { demo: true, preload });

const standalone = shadowHome();
try {
  const env = { PATH: process.env.PATH, HOME: standalone.home, OS_PUBLIC_ORIGIN: "https://mso.example.com",
    OS_SESSION_SECRET: SECRET, NODE_ENV: "production", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
  const missing = spawnSync("rust-shell/target/debug/mso-server", ["--dev-shared-quota"], {
    env, stdio: "ignore", timeout: 2000,
  });
  assert.ok(missing.status > 0, "refuse startup without authenticated parent sockets");
  // A lost decision still consumed the tenth slot. A fresh private channel sees
  // the same pool and cannot reissue the grant. No package command is involved.
  execFileSync("bun", ["--no-env-file", "-e", `
    import assert from "node:assert/strict";
    import { authority, packages, registerReader, serveAdmission } from "./scripts/lib/rust-port-admission.mjs";
    registerReader();
    const input = { host: "mso.example.com", cookie: process.env.FIXTURE_COOKIE, path: packages, method: "GET", id: 1 };
    const decide = authority();
    for (const change of [{ actor: "forged" }, { limit: 50 }, { path: "/api/v1/sys/services" }, { method: "POST" }, { id: 2 }]) {
      await assert.rejects(decide({ ...input, ...change }));
    }
    for (let id = 1; id <= 9; id++) assert.equal((await decide({ ...input, id })).status, 200);
    await assert.rejects(decide({ ...input, id: 9 }));
    const frame = Buffer.from(JSON.stringify(input) + String.fromCharCode(10));
    await assert.rejects(serveAdmission([frame], { write() { throw new Error("lost reply"); } }), /lost reply/);
    assert.equal((await authority()(input)).status, 429);
  `], { env: { ...env, FIXTURE_COOKIE: viewer.Cookie } });
  console.log("Unpaired startup, forged fields, duplicate sequence and lost grant checks passed");
  const server = await standalone.start(false);
  const r = await response(server.port, path, {}, "GET");
  assert.equal(r.status, 404);
  assert.equal(JSON.parse(r.body).error, "not_ported");
} finally {
  await standalone.close();
}
console.log("Total exact Bun vs paired comparisons", comparisons, "standalone unchanged");
