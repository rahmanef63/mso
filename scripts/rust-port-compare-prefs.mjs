#!/usr/bin/env node
// Compare the real Bun router and mso-server in a disposable home.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync,
  rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, device, freePort, ready, send, session } from "./lib/rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const bin = name => join(root, "rust-shell/target/debug", name);
const scratch = mkdtempSync(join(tmpdir(), "mso-prefs-"));
const home = join(scratch, "home");
const standard = process.argv.includes("--default-path");
const file = standard ? join(home, ".mso/prefs.json") : join(home, "test prefs.json");
const route = "/api/prefs";
const children = [];
const env = { PATH: process.env.PATH, HOME: home, NODE_ENV: "production",
  OS_PUBLIC_ORIGIN: "https://mso.example.com", OS_SESSION_SECRET: SECRET, ...(!standard && { OS_PREFS_PATH: "~/test prefs.json" }) };

async function start(bun, settings = {}) {
  const port = await freePort();
  const child = spawn(bun ? "bun" : bin("mso-server"), bun ?
    [join(root, "scripts/server.mjs"), "--hostname", "127.0.0.1", "--port", String(port)] : [], {
    cwd: scratch, env: { ...env, MSO_SERVER_PORT: String(port), ...settings }, stdio: "ignore",
  });
  children.push(child);
  await ready(port, "/api/health");
  return { child, port };
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const closed = once(child, "exit");
  child.kill("SIGTERM");
  await closed;
}
const signed = id => ({ Cookie: "__Host-session=" + session({ device_id: device(id) }) });
const viewer = signed(3);
const data = { tweaks: { theme: "dark", custom: "☁  sky" }, quicklinks: [{ title: "x", url: "/" }],
  updatedAt: 1234567890, unknown: [false, null, { x: 1.5 }] };
const probes = [
  ["anonymous", {}, 401], ["revoked", signed(4), 401],
  ["expired", { Cookie: "__Host-session=" + session({ expires_at: 1 }) }, 401],
  ["forged", { "X-MSO-Native-Authorized": route }, 401],
  ["owner", signed(1), 200], ["operator", signed(2), 200], ["viewer", viewer, 200],
  ["query", viewer, 200, "?refresh=1"], ["slash", viewer, 200, "/"],
  ["HEAD", viewer, 200, "", "HEAD"], ["anonymous HEAD", {}, 401, "/", "HEAD"],
  ["unsupported", { "Sec-Fetch-Site": "same-origin" }, 405, "", "PUT"],
  ["cross-site", { "Sec-Fetch-Site": "cross-site" }, 403, "", "DELETE"],
];
const stores = [
  ["missing", null], ["corrupt", '{"broken":'], ["array", "[]"], ["null", "null"],
  ["empty", ""], ["string", '"hi"'], ["number", "12"], ["boolean", "true"],
  ["directory", null], ["unreadable", '{"private":true}'],
];
function snapshot() {
  const files = readdirSync(standard ? join(home, ".mso") : home).sort();
  if (!existsSync(file)) return { files };
  const { ino, mtimeNs, ctimeNs, mode } = statSync(file, { bigint: true });
  return { files, ino, mtimeNs, ctimeNs, mode };
}
async function request(port, [, headers, , suffix = "", method = "GET"]) {
  const before = snapshot();
  const r = await send(port, route + suffix, { headers, method });
  assert.deepEqual(snapshot(), before);
  const fields = ["cache-control", "content-type", "x-content-type-options", "allow"];
  return { status: r.status, body: r.body, headers: Object.fromEntries(fields.map(k => [k, r.headers[k] ?? null])),
    handler: r.headers["x-mso-native-handler"] ?? null };
}
async function run(port) {
  const replies = [];
  writeFileSync(file, JSON.stringify(data, null, 2), { mode: 0o600 });
  for (const probe of probes) {
    const reply = await request(port, probe);
    assert.equal(reply.status, probe[2], probe[0]);
    if (probe[4] === "HEAD") assert.equal(reply.body, "");
    else if (reply.status === 200 || reply.status === 401) assert.deepEqual(JSON.parse(reply.body),
      reply.status === 200 ? data : { error: "Unauthorized" });
    replies.push(reply);
  }
  assert.deepEqual(readFileSync(file, "utf8"), JSON.stringify(data, null, 2));
  for (const [name, raw] of stores) {
    rmSync(file, { force: true, recursive: true });
    if (name === "directory") mkdirSync(file);
    if (raw !== null) writeFileSync(file, raw, { mode: 0o600 });
    if (name === "unreadable") chmodSync(file, 0);
    const reply = await request(port, probes[6]);
    assert.equal(reply.status, 200, name);
    assert.equal(reply.body, "{}", name);
    replies.push(reply);
  }
  rmSync(file, { force: true });
  writeFileSync(file, JSON.stringify(data), { mode: 0o600 });
  return replies;
}
try {
  symlinkSync(join(root, "app"), join(scratch, "app"), "dir");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  const bun = await start(true);
  const baseline = await run(bun.port);
  const post = ["delegated POST", { ...viewer, "Sec-Fetch-Site": "same-origin" }, 401, "", "POST"];
  assert.equal((await request(bun.port, post)).status, 401);
  assert.equal((await request(bun.port, ["empty POST", { ...signed(1), "Sec-Fetch-Site": "same-origin" },
    400, "", "POST"])).status, 400);
  console.log("Bun baseline:", baseline.length, "cases");
  if (process.argv.includes("--baseline")) {
    console.log([0, 6, 9, 11, 12].map(i => baseline[i]));
  } else {
    const settings = { MSO_BUN_ORIGIN: "http://127.0.0.1:" + bun.port };
    const fallback = await start(false, { ...settings, OS_SESSION_SECRET: SECRET + "-different" });
    assert.deepEqual(await request(fallback.port, probes[6]), baseline[6]);
    await stop(bun.child);
    const failure = await request(fallback.port, probes[6]);
    assert.equal(failure.status, 502);
    assert.equal(failure.handler, null);
    const native = await start(false, settings);
    const unported = await request(native.port, post);
    assert.equal(unported.status, 404);
    assert.equal(unported.handler, null);
    assert.deepEqual(JSON.parse(unported.body), { error: "not_ported", path: route, owner: "bun" });
    const actual = await run(native.port);
    assert.deepEqual(actual, baseline.map(reply => ({ ...reply, handler: "prefs" })));
    console.log("Native with Bun stopped:", actual.length, "matched. Fallback and offline refusal passed.");
  }
} finally {
  await Promise.all(children.map(stop));
  rmSync(scratch, { recursive: true, force: true });
}
