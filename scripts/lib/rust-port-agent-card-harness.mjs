// Shared disposable-home harness for the A2A agent-card comparison.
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
import { freePort, ready, send } from "./rust-port-shadow.mjs";

export const root = fileURLToPath(new URL("../../", import.meta.url));
const bin = name => join(root, "rust-shell/target/debug", name);
export const ROUTE = "/.well-known/agent-card.json";
const FIELDS = ["cache-control", "content-type", "x-content-type-options", "allow"];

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
  const walk = (rel) => {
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

export function newHome() {
  const scratch = mkdtempSync(join(tmpdir(), "mso-agent-card-"));
  const home = join(scratch, "home");
  mkdirSync(home);
  symlinkSync(join(root, "app"), join(scratch, "app"), "dir");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  assert.ok(readNoFollow(join(home, ".mso/auth-devices.json")).length > 0);
  return { scratch, home, close: () => rmSync(scratch, { recursive: true, force: true }) };
}

function baseEnv(home, port) {
  return {
    PATH: process.env.PATH, HOME: home, NODE_ENV: "production",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", MSO_SERVER_PORT: String(port),
  };
}

export async function startServer(kind, { scratch, home, port, env }) {
  const child = spawn(kind === "bun" ? "bun" : bin("mso-server"),
    kind === "bun" ? [join(root, "scripts/server.mjs"), "--hostname", "127.0.0.1", "--port", String(port)] : [],
    { cwd: scratch, env: { ...baseEnv(home, port), ...env }, stdio: "ignore" });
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
  const r = await send(port, target, { headers, method });
  return {
    status: r.status,
    headers: Object.fromEntries(FIELDS.map(k => [k, r.headers[k] ?? null])),
    body: r.body,
    handler: r.headers["x-mso-native-handler"] ?? null,
  };
}

function normalize(reply, port) {
  return {
    ...reply,
    body: reply.body
      .replaceAll(`http://127.0.0.1:${port}`, "http://127.0.0.1:<port>")
      .replaceAll(`http://localhost:${port}`, "http://localhost:<port>"),
  };
}

const sessionsDir = home => join(home, ".mso/agent-sessions");
export function sessionRecord(id, extra = {}) {
  return {
    id, principalHash: "a".repeat(64), source: "cli", name: "milo",
    title: "Alpha Session", titleSource: "auto",
    createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-04T00:00:00.000Z",
    memorySnapshot: {}, history: [], events: [], estimatedTokens: 1,
    lifetimeEstimatedTokens: 1, compactThresholdTokens: 700000,
    compactionCount: 0, archiveCount: 0, ...extra,
  };
}
export function writeSession(home, id, record, mode = 0o600) {
  const dir = sessionsDir(home);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, id + ".json");
  writeFileSync(file, JSON.stringify(record), { mode });
  chmodSync(file, mode);
  return file;
}

export const results = { variants: 0, cases: 0 };
export async function compare(envForPort, cases, { setup } = {}) {
  const f = newHome();
  try {
    if (setup) setup(f);
    const expected = [];
    const portBun = await freePort();
    const envBun = typeof envForPort === "function" ? envForPort(portBun) : envForPort;
    const bun = await startServer("bun", { ...f, port: portBun, env: envBun });
    const before = snapshot(f.home);
    for (const [name, probe, expectedStatus] of cases) {
      const reply = normalize(await request(portBun, probe), portBun);
      if (expectedStatus !== undefined) assert.equal(reply.status, expectedStatus, "Bun " + name);
      assert.equal(reply.handler, null, "Bun handler " + name);
      if (probe[0] === "HEAD") assert.equal(reply.body, "", "Bun HEAD " + name);
      expected.push({ name, reply });
    }
    await stop(bun);
    assert.deepEqual(snapshot(f.home), before, "Bun changed the fixture home");

    const portRust = await freePort();
    const envRust = typeof envForPort === "function" ? envForPort(portRust) : envForPort;
    const rust = await startServer("rust", { ...f, port: portRust, env: envRust });
    const beforeRust = snapshot(f.home);
    for (const [index, [name, probe]] of cases.entries()) {
      const reply = normalize(await request(portRust, probe), portRust);
      assert.equal(reply.handler, "agent_card", "native marker " + name);
      if (probe[0] === "HEAD") assert.equal(reply.body, "", "Rust HEAD " + name);
      const base = expected[index].reply;
      assert.deepEqual({ ...reply, handler: base.handler }, base, name);
    }
    await stop(rust);
    assert.deepEqual(snapshot(f.home), beforeRust, "Rust changed the fixture home");
    results.variants += 1;
    results.cases += cases.length;
  } finally {
    f.close();
  }
}
export const GET = "GET", HEAD = "HEAD";
export const get = (suffix = "", headers = {}) => [GET, ROUTE + suffix, headers];
export const head = (suffix = "", headers = {}) => [HEAD, ROUTE + suffix, headers];
