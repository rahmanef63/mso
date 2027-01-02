#!/usr/bin/env node
// Demonstrate why a second local limiter cannot preserve the Bun quota.
// Both listeners see identical disposable device stores and no real package manager.
import assert from "node:assert/strict";
import { writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { shadowHome, signed, response } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";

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
