#!/usr/bin/env node
// Each listener sees only local synthetic commands. No user manager, repo or timer is queried.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { signed } from "./lib/rust-port-home.mjs";
import { checkReads } from "./lib/rust-port-read-check.mjs";

const path = "/api/v1/sys/update/automation", owner = signed(1);
const bun = execFileSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" });
const user = "fixture-owner";
const prefs = { updates: { auto: true, channel: "stable" } };
const last = { lastAttemptAt: 123, channel: "main", lastResult: "failed", consecutiveFailures: "2", detail: "x".repeat(301) };
const git = "git branch --show-current";
const manager = "systemctl --user show-environment";
const timer = "mso-auto-update.timer";
const loaded = "systemctl --user show -p LoadState --value " + timer;
const enabled = "systemctl --user is-enabled " + timer;
const active = "systemctl --user is-active " + timer;
const next = "systemctl --user show -p NextElapseUSecRealtime --value " + timer;
const service = p => "systemctl show -p " + p + " --value mso.service";
const fallback = "setsid --version";
const normal = { [git]: "main", [manager]: "SYNTHETIC_VALUE=keep-private",
  [loaded]: "loaded", [enabled]: "enabled", [active]: "active", [next]: "  Mon 10:00 ",
  [service("LoadState")]: "loaded", [service("User")]: user, [service("Restart")]: "always" };

function install(dir, commands) {
  mkdirSync(dir);
  symlinkSync(bun, join(dir, "bun"));
  const log = join(dir, "calls");
  writeFileSync(log, "");
  for (const binary of ["git", "systemctl", "setsid"]) {
    const rules = Object.entries(commands).filter(([cmd]) => cmd.startsWith(binary + " "))
      .map(([cmd, out]) => `  '${cmd}') ${out === null ? "exit 1" : "printf '%s\\n' '" + out.replaceAll("'", "'\\''") + "'"} ;;`).join("\n");
    writeFileSync(join(dir, binary), `#!/bin/sh
printf '%s\\n' "${binary} $*" >> "$PATH/calls"
if [ -n "$OS_SESSION_SECRET" ]; then echo inherited >> "$PATH/calls"; fi
case "${binary} $*" in
${rules}
  *) exit 99 ;;
esac
`, { mode: 0o700 });
  }
  const expected = [git, loaded, enabled, active];
  if (commands[loaded] === "loaded") expected.push(next);
  if (commands[git] === "main") {
    expected.push(manager);
    if (commands[manager] === null) expected.push(fallback);
    else expected.push(service("LoadState"), service("User"), service("Restart"));
  }
  return (r, native) => {
    const calls = readFileSync(log, "utf8").split("\n").filter(Boolean);
    writeFileSync(log, "");
    if (native) assert.ok(!calls.includes("inherited"), "session secret passed to command");
    assert.deepEqual(calls.filter(c => c !== "inherited").sort(), r.status === 200 ? expected.sort() : []);
    assert.ok(!Buffer.from(r.body, "base64").toString().includes("keep-private"));
  };
}

const cases = [[path, owner, 200], [path + "/?ignored=1", owner, 200], [path, owner, 200, "HEAD"],
  [path, {}, 401], [path, signed(2), 401], [path, signed(3), 401], [path, signed(4), 401],
  [path, { Authorization: "Bearer synthetic" }, 401], [path, signed(3), 401, "HEAD"],
  [path, { "Sec-Fetch-Site": "same-origin" }, 405, "PATCH"],
  [path, { "Sec-Fetch-Site": "cross-site" }, 403, "DELETE"]];

for (const [i, [changes, pref, state, demo]] of [
  [{}, prefs, last],
  [{ [loaded]: null, [git]: null }, prefs, undefined],
  [{ [loaded]: "not-found", [git]: "" }, undefined, undefined],
  [{ [enabled]: "disabled", [next]: "n/a", [git]: "topic" }, prefs, { consecutiveFailures: -1 }],
  [{ [active]: null, [next]: null, [manager]: null, [fallback]: "ok" }, prefs, { consecutiveFailures: true }],
  [{ [manager]: null, [fallback]: null }, "{", "{"],
  [{ [service("LoadState")]: "not-found" }, [], []],
  [{ [service("Restart")]: "no" }, { updates: { auto: 1, channel: "wrong" } }, {lastResult:"bad"}],
  [{ [service("User")]: "another-user" }, prefs, {lastAttemptAt: 1.2, consecutiveFailures:"0x10"}],
  [{ [service("User")]: null }, prefs, {lastResult:"ok", channel:"stable", detail:"🌱".repeat(151)}],
  [{ [enabled]: null, [active]: "inactive", [next]: "" }, null, null],
  [{}, prefs, last, true],
  [{}, prefs, last],
].entries()) {
  await checkReads("automation", {}, home => {
    const dir = join(home, "../commands");
    const afterProbe = install(dir, { ...normal, ...changes });
    const runtime = { PATH: dir, NEXT_PUBLIC_OS_DEMO: demo ? "1" : "0" };
    if (i !== 12) runtime.USER = user;
    const alt = i === 3;
    if (alt) {
      runtime.OS_PREFS_PATH = "~/custom-prefs";
      runtime.MSO_AUTO_UPDATE_STATE = " " + join(home, "custom-last") + " ";
    }
    for (const [file, value] of [[alt ? "custom-prefs" : ".mso/prefs.json", pref],
      [alt ? "custom-last" : ".mso/auto-update-state.json", state]]) {
      if (value === undefined) continue;
      if (value === null) mkdirSync(join(home, file));
      else writeFileSync(join(home, file), value === "{" ? value : JSON.stringify(value));
    }
    if (!i) return { runtime, afterProbe, cases, fallback: 0,
      unported: [[path, "POST"], [path + "/", "POST"], ["/api/v1/sys/update", "GET"]] };
    return { runtime, afterProbe, cases: demo ? [[path, owner, 401], [path, {}, 401]] : [cases[0]] };
  });
}
