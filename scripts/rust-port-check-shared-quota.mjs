#!/usr/bin/env node
// Demonstrate why a second local limiter cannot preserve the Bun quota.
// Both listeners see identical disposable device stores and no real package manager.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed, response } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";

// Pin the inclusive reset boundary and pool isolation in a disposable process.
execFileSync("bun", ["--no-env-file", "-e", `
  import assert from "node:assert/strict";
  import { rateLimited, rateLimitedUntrusted } from "./lib/host/rate-limit.ts";
  let now = 1000;
  Date.now = () => now;
  const key = "sys-package-updates:fixture";
  const check = () => rateLimited(key, 10, 60000);
  for (let i = 0; i < 10; i++) assert.equal(check(), false);
  now += 60000;
  assert.equal(check(), true);
  for (let i = 0; i < 4100; i++) rateLimitedUntrusted("fixture-" + i, 1, 100);
  assert.equal(check(), true);
  now += 1;
  assert.equal(check(), false);
  for (let i = 0; i < 4095; i++) rateLimited("projects.candidates:" + i, 30, 60000);
  for (let i = 1; i < 10; i++) assert.equal(check(), false);
  rateLimited("sys-services-list:fixture", 30, 60000);
  assert.equal(check(), true);
  assert.equal(rateLimited("projects.candidates:0", 1, 60000), false);
`], { env: { PATH: process.env.PATH } });
console.log("Fixed window, isolated untrusted pool and privileged eviction order passed");

const f = shadowHome({ BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" });
const bin = join(f.home, "../fake-apt");
writeFileSync(bin, `#!/bin/sh
[ "$*" = "list --upgradable" ] || exit 1
echo apt >> "$0.log"
echo "fixture/stable 2.0 amd64 [upgradable from: 1.0]"
`, { mode: 0o700 });
const settings = { MSO_PACKAGE_MANAGER: "apt", MSO_APT_BIN: bin };
try {
  const a = await f.start(true, settings);
  const b = await f.start(true, settings);
  const before = snapshot(f.home);
  const viewer = signed(3);
  for (const [path, limit, ok, error] of [
    ["/api/v1/sys/packages", 10, 200, "too many package update checks"],
    ["/api/v1/projects/candidates", 30, 400, "rate_limited"],
  ]) {
    const start = Date.now();
    const call = (port, headers) => response(port, path, headers, "GET");
    assert.equal((await call(a.port, {})).status, 401);
    for (let i = 0; i < limit; ++i) {
      const r = await call(a.port, viewer);
      assert.equal(r.status, ok);
      if (ok === 200) {
        assert.equal(JSON.parse(r.body).updates[0].name, "fixture");
        assert.equal(r.headers["cache-control"], "no-store");
      } else assert.equal(JSON.parse(r.body).error, "project_and_query_required");
    }
    const blocked = await call(a.port, viewer);
    assert.equal(blocked.status, 429);
    assert.equal(JSON.parse(blocked.body).error, error);
    assert.equal((await call(b.port, viewer)).status, ok);
    assert.equal((await call(a.port, signed(2))).status, ok);
    assert.equal((await call(a.port, viewer)).status, 429);
    assert.ok(Date.now() - start < 60000);
    console.log(path, { limit, sameProcess: 429, secondProcess: ok, secondDevice: ok });
  }
  assert.equal(readFileSync(bin + ".log", "utf8"), "apt\n".repeat(12));
  assert.deepEqual(snapshot(f.home), before);
} finally {
  await f.close();
}
