import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const LIB = path.resolve("scripts/lib/camoufox-session.sh");
const LAUNCHER = path.resolve("scripts/camoufox-vnc-service");

let tmp = "";
beforeEach(() => { tmp = mkdtempSync(path.join(os.tmpdir(), "camoufox-session-")); });
afterEach(() => rmSync(tmp, { recursive: true, force: true }));

function bin(name: string, body: string) {
  const dir = path.join(tmp, "bin");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  writeFileSync(file, `#!/usr/bin/env bash\n${body}\n`);
  chmodSync(file, 0o755);
}

function run(script: string, env: Record<string, string> = {}) {
  const result = spawnSync("bash", ["-c", `set -euo pipefail; . "${LIB}"; ${script}`], {
    encoding: "utf8",
    timeout: 12_000,
    env: { PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`, HOME: tmp, ...env },
  });
  return { code: result.status, out: result.stdout.trim(), err: result.stderr };
}

describe("camoufox profile selection", () => {
  it("keeps the original profile and snapshot paths when no name is given", () => {
    expect(run("camoufox_resolve_profile").out).toBe(
      `${tmp}/.local/share/camoufox/profiles/linkedin\t${tmp}/.local/state/camoufox/session-backup`,
    );
  });

  it("gives a named profile its own directory and its own snapshot generations", () => {
    expect(run("camoufox_resolve_profile", { CAMOUFOX_PROFILE_NAME: "work-2" }).out).toBe(
      `${tmp}/.local/share/camoufox/profiles/work-2\t${tmp}/.local/state/camoufox/session-backup-work-2`,
    );
  });

  it("refuses names that could escape the profile root", () => {
    for (const name of ["../linkedin", "Work", "a/b", "-x", "x".repeat(33)]) {
      const result = run("camoufox_resolve_profile", { CAMOUFOX_PROFILE_NAME: name });
      expect(result.code, name).not.toBe(0);
      expect(result.err).toContain("refusing profile name");
    }
  });

  it("lets an explicit CAMOUFOX_PROFILE directory win", () => {
    const out = run("camoufox_resolve_profile", { CAMOUFOX_PROFILE: "/srv/p", CAMOUFOX_PROFILE_NAME: "ops" }).out;
    expect(out).toBe(`/srv/p\t${tmp}/.local/state/camoufox/session-backup-ops`);
  });
});

describe("camoufox idle watch", () => {
  const watch = (sleepFor: number) =>
    `sleep ${sleepFor} & t=$!; camoufox_idle_watch 6080 2 1 "$t" & w=$!; rc=0; wait "$t" || rc=$?; kill "$w" 2>/dev/null || true; echo "rc=$rc"`;

  it("signals the session once nobody has been connected for the limit", () => {
    bin("ss", "exit 0");
    const result = run(watch(8));
    expect(result.out).toContain("rc=143");
    expect(result.err).toContain("no viewer for 2s");
  });

  it("leaves the session alone while a viewer stays connected", () => {
    bin("ss", 'echo "0 0 127.0.0.1:6080 127.0.0.1:51000"');
    expect(run(watch(4)).out).toContain("rc=0");
  });

  it("treats an unanswerable ss as in use instead of stopping blind", () => {
    bin("ss", "exit 1");
    expect(run(watch(4)).out).toContain("rc=0");
  });
});

describe("camoufox launcher idle stop", () => {
  it("runs the named profile and exits cleanly when the idle stop fires", () => {
    const browserArgs = path.join(tmp, "browser-args");
    const browser = path.join(tmp, "fake-browser");
    writeFileSync(browser, `#!/usr/bin/env bash\necho "$@" > "${browserArgs}"\nexec sleep 60\n`);
    chmodSync(browser, 0o755);
    bin("python3", `echo "${browser}"`);
    bin("xauth", "cat >/dev/null");
    for (const name of ["Xvfb", "matchbox-window-manager", "websockify"]) bin(name, "exec sleep 60");
    bin("x11vnc", 'case "$*" in *-remote*) exit 0 ;; esac; exec sleep 60');
    bin("dpkg-query", "echo 1.0");
    bin("ss", "exit 0");
    const novnc = path.join(tmp, "novnc");
    mkdirSync(novnc);
    writeFileSync(path.join(novnc, "vnc.html"), "");
    writeFileSync(path.join(tmp, "passwd"), "x");
    const runtime = path.join(tmp, "run");
    mkdirSync(runtime, { mode: 0o700 });

    const result = spawnSync("bash", [LAUNCHER], {
      encoding: "utf8",
      timeout: 14_000,
      env: {
        PATH: `${path.join(tmp, "bin")}:${process.env.PATH}`,
        HOME: tmp,
        XDG_RUNTIME_DIR: runtime,
        CAMOUFOX_PROFILE_NAME: "work",
        CAMOUFOX_IDLE_STOP_SEC: "2",
        CAMOUFOX_IDLE_POLL_SEC: "1",
        CAMOUFOX_NOVNC_SOURCE: novnc,
        CAMOUFOX_VNC_PASSWD: path.join(tmp, "passwd"),
        CAMOUFOX_DISPLAY_NUM: "193",
      },
    });

    expect(result.status, result.stderr).toBe(0);
    expect(result.stderr).toContain("no viewer for 2s");
    const profile = path.join(tmp, ".local/share/camoufox/profiles/work");
    expect(readFileSync(browserArgs, "utf8")).toContain(`--profile ${profile}`);
    expect(existsSync(path.join(tmp, ".local/share/camoufox/profiles/linkedin"))).toBe(false);
  });

  it("refuses a non-numeric idle setting before touching the profile", () => {
    const result = spawnSync("bash", [LAUNCHER], {
      encoding: "utf8",
      env: { PATH: process.env.PATH, HOME: tmp, CAMOUFOX_IDLE_STOP_SEC: "soon" },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("must be whole seconds");
    expect(existsSync(path.join(tmp, ".local/share/camoufox"))).toBe(false);
  });
});
