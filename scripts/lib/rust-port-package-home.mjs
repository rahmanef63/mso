import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome, response } from "./rust-port-home.mjs";
import { SECRET, freePort } from "./rust-port-shadow.mjs";

export const path = "/api/v1/sys/packages";
const entry = fileURLToPath(new URL("../rust-port-quota-dev.mjs", import.meta.url));
const args = { apt: "list --upgradable", dnf: "-q check-update --cacheonly", yum: "-q check-update -C",
  pacman: "-Qu", zypper: "--no-refresh --non-interactive list-updates" };

export async function withPair(manager, test, { demo = false, preload = "" } = {}) {
  assert.ok(Object.hasOwn(args, manager));
  const f = shadowHome();
  const dir = join(f.home, "..");
  const bin = join(dir, "fixture-" + manager);
  const log = bin + ".log";
  const env = {
    PATH: process.env.PATH, HOME: f.home, NODE_ENV: "production", NEXT_PUBLIC_OS_DEMO: demo ? "1" : "0",
    OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_SESSION_SECRET: SECRET, FIXTURE_TOKEN: "fake-only",
    MSO_PACKAGE_MANAGER: manager, BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
  };
  // Every manager points to the disposable executable, even if selection regresses.
  for (const key of Object.keys(args)) env["MSO_" + key.toUpperCase() + "_BIN"] = bin;
  writeFileSync(log, "");
  function program(stdout, code = 0, stderr = "") {
    writeFileSync(bin, `#!/bin/sh
if [ "$*" != "${args[manager]}" ] || [ "$LC_ALL" != C ] || [ -n "$OS_SESSION_SECRET$FIXTURE_TOKEN" ]; then
  echo invalid >> "$0.log"; exit 9
fi
echo ok >> "$0.log"
/bin/cat "$0.out"
/bin/cat "$0.err" >&2
exit ${code}
`, { mode: 0o700 });
    writeFileSync(bin + ".out", stdout);
    writeFileSync(bin + ".err", stderr);
  }
  program("fixture/main 2 all [upgradable from: 1]\n");
  const bun = await freePort(), rust = await freePort();
  const argv = ["--no-env-file"];
  if (preload) {
    writeFileSync(join(dir, "clock.mjs"), preload);
    argv.push("--preload", join(dir, "clock.mjs"));
  }
  const child = spawn("bun", [...argv, entry, String(bun), String(rust)], {
    cwd: dir, env, stdio: ["ignore", "ignore", "inherit"],
  });
  const count = () => {
    const calls = readFileSync(log, "utf8").trim().split("\n").filter(Boolean);
    assert.ok(calls.every(c => c === "ok"));
    return calls.length;
  };
  try {
    for (const port of [bun, rust]) {
      let r;
      for (let i = 0; i < 100 && child.exitCode === null; ++i) {
        try { r = await response(port, path, {}, "GET"); break; }
        catch { await new Promise(resolve => setTimeout(resolve, 50)); }
      }
      assert.equal(r?.status, 401, "listener did not deny anonymous access");
      assert.equal(r.handler, port === bun ? null : "packages");
    }
    await test({ bun, rust, program, count, home: f.home, bin });
    count();
  } finally {
    await f.stop(child);
    await f.close();
  }
}
