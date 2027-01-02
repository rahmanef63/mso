// Shared disposable-home harness for the ArtCraft comparison.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, mkdtempSync,
  openSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, freePort, ready, send } from "./rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const bin = name => join(root, "rust-shell/target/debug", name);
export const FIELDS = ["cache-control", "content-type", "x-content-type-options", "allow",
  "content-security-policy", "content-length"];
export const DYNAMIC_MEMORY = ["timestamp", "hostAvailableMiB", "msoBaselineRssMiB",
  "cgroupCurrentMiB", "cgroupHeadroomMiB"];
export const MEMORY_KEYS = ["timestamp", "combinedCapMiB", "workerMaxCapMiB", "hostTotalMiB",
  "hostAvailableMiB", "osReserveMiB", "msoBaselineRssMiB", "cgroupCurrentMiB",
  "cgroupMaxMiB", "cgroupHeadroomMiB", "availableWorkerMiB", "hardLimitMechanism",
  "hardLimitAvailable", "idleArtcraftPids", "admissible"];
export const BUN_BIN = execFileSync("bun", ["-e", "process.stdout.write(process.execPath)"], { encoding: "utf8" });
export const ARTIFACT = "/api/v1/artcraft/preview/artifact";
export const CATALOG = "/api/v1/artcraft";
export const JOBS = "/api/v1/artcraft/jobs";
export const JOB = JOBS + "/ac_1";

export function readNoFollow(path) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    assert.ok(stat.isFile(), "fixture read must be a regular file: " + path);
    return readFileSync(fd);
  } finally {
    closeSync(fd);
  }
}

export function snapshot(home) {
  const rows = [];
  const walk = rel => {
    const abs = rel ? join(home, rel) : home;
    for (const name of readdirSync(abs)) {
      const next = rel ? rel + "/" + name : name;
      const stat = lstatSync(join(home, next), { bigint: true });
      rows.push([next, stat.size, stat.mode, stat.ino, stat.mtimeNs, stat.ctimeNs]);
      if (stat.isDirectory()) walk(next);
    }
  };
  walk("");
  return rows.sort((a, b) => a[0].localeCompare(b[0]));
}

export function listing(dir) {
  const rows = [];
  const walk = rel => {
    const abs = rel ? join(dir, rel) : dir;
    for (const name of readdirSync(abs)) {
      const next = rel ? rel + "/" + name : name;
      const stat = lstatSync(join(dir, next));
      rows.push([next, stat.isDirectory() ? "dir" : "file", stat.mode & 0o777]);
      if (stat.isDirectory()) walk(next);
    }
  };
  walk("");
  return rows.sort((a, b) => a[0].localeCompare(b[0]));
}

export function newHome() {
  const scratch = mkdtempSync(join(tmpdir(), "mso-artcraft-"));
  const home = join(scratch, "home");
  mkdirSync(home);
  symlinkSync(join(root, "app"), join(scratch, "app"), "dir");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  assert.ok(readNoFollow(join(home, ".mso/auth-devices.json")).length > 0);
  const artcraft = join(home, ".mso/artcraft");
  const commands = join(scratch, "commands");
  mkdirSync(commands, { mode: 0o700 });
  symlinkSync(BUN_BIN, join(commands, "bun"));
  const log = join(scratch, "calls.log");
  writeFileSync(log, "", { mode: 0o600 });
  return { scratch, home, artcraft, commands, log, close: () => rmSync(scratch, { recursive: true, force: true }) };
}

export function writeCommands(f, hardLimit) {
  const quote = s => "'" + s.replaceAll("'", "'\\''") + "'";
  writeFileSync(join(f.commands, "ps"), `#!/bin/sh
printf '%s\\n' "ps $*" >> ${quote(f.log)}
case "$*" in
  "-eo pid,comm")
    printf '    PID COMMAND\\n'
    printf '   4242 photocraft-cli\\n'
    printf '   5151 craft-anything-\\n'
    printf '   6262 unrelated\\n'
    printf '   7777 mso-shell-host\\n'
    ;;
  "-eo pid,rss,args")
    printf '  PID   RSS COMMAND\\n'
    printf '%s 1024 /usr/bin/bun scripts/server.mjs --port 1\\n' "$PPID"
    printf '  8888 2048 /usr/bin/node server.mjs\\n'
    printf '  7777 512 /usr/bin/mso-shell-host\\n'
    ;;
  *) exit 99 ;;
esac
`, { mode: 0o700 });
  writeFileSync(join(f.commands, "systemd-run"), `#!/bin/sh
printf '%s\\n' "systemd-run $*" >> ${quote(f.log)}
if [ -n "$OS_SESSION_SECRET" ]; then printf '%s\\n' inherited >> ${quote(f.log)}; fi
exit ${hardLimit ? 0 : 1}
`, { mode: 0o700 });
}

export function baseEnv(f, port, hardLimit, extra = {}) {
  return {
    PATH: f.commands, HOME: f.home, NODE_ENV: "production",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", BUN_INSTALL_CACHE_DIR: join(f.scratch, "bun-cache"), MSO_SERVER_PORT: String(port),
    OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_SESSION_SECRET: SECRET,
    MSO_ARTCRAFT_DIR: f.artcraft, OS_AUDIT_LOG: join(f.scratch, "audit.log"),
    ...(hardLimit === undefined ? {} : {}), ...extra,
  };
}

export async function startServer(kind, f, port, hardLimit, extra = {}) {
  writeCommands(f, hardLimit);
  const child = spawn(kind === "bun" ? "bun" : bin("mso-server"),
    kind === "bun" ? [join(root, "scripts/server.mjs"), "--hostname", "127.0.0.1", "--port", String(port)] : [],
    { cwd: f.scratch, env: baseEnv(f, port, hardLimit, extra), stdio: "ignore" });
  await ready(port, "/api/health");
  return child;
}

export async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "exit");
  child.kill("SIGTERM");
  await closed;
}

export async function request(port, [method = "GET", target, headers = {}]) {
  const r = await send(port, target, { headers, method, encoding: "base64" });
  return {
    status: r.status,
    headers: r.headers,
    body: r.body,
    handler: r.headers["x-mso-native-handler"] ?? null,
  };
}
