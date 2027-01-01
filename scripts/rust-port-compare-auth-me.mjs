#!/usr/bin/env node
// Shadow comparison for GET /api/auth/me and /api/status (docs/RUST-PORT.md, "Porting one route group").
// Starts Bun on a synthetic home, one shell host that forwards to it, one that checks the
// session in Rust, and the replacement server. Sends each of them the same requests, also
// while the device store changes, and exits 1 on a difference. Loopback only; it never reads
// the real ~/.mso or .env.local, and prints no token.
//
//   cargo build --release -p mso-shell-host -p mso-server   (in rust-shell/)
//   bun scripts/rust-port-compare-auth-me.mjs [--json] [--debug]
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, comparable, device, freePort, ready, send, sendHead, session } from "./lib/rust-port-shadow.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (name) => path.join(root, "rust-shell/target", process.argv.includes("--debug") ? "debug" : "release", name);
const ME = "/api/auth/me";
const dir = mkdtempSync(path.join(tmpdir(), "mso-port-auth-me-"));
const home = path.join(dir, "home");
const storeFile = path.join(home, ".mso/auth-devices.json");
const envFile = path.join(dir, "env.local");
const children = [];
const problems = [];
const rows = [];
let ports;

function start(command, args, env = {}) {
  const child = spawn(command, args, {
    cwd: dir, stdio: ["ignore", "ignore", "inherit"],
    env: { PATH: process.env.PATH, HOME: home, LANG: "C.UTF-8", NODE_ENV: "production", ...env },
  });
  children.push(child);
  return child;
}

/** Bun writes this file with a rename as well, so no reader sees half of it. */
function writeStore(change) {
  const next = typeof change === "string" ? change : JSON.stringify({ ...JSON.parse(original), ...change });
  writeFileSync(`${storeFile}.new`, next, { mode: 0o600 });
  renameSync(`${storeFile}.new`, storeFile);
}
let original = "";

const handler = (reply) => reply.headers["x-mso-native-handler"] ?? null;
const cookie = (value, name = "__Host-session") => ({ headers: { Cookie: `${name}=${value}` } });

/** `by` is the runtime expected to answer for the Rust host: "rust" or "bun". */
async function compare(name, options, { by = "rust", target = ME, signedIn, server = true } = {}) {
  const ask = options.method === "HEAD" ? sendHead : send;
  const [bun, rust, axum] = await Promise.all([ports.viaBun, ports.viaRust, ports.server].map((port) => ask(port, target, options)));
  const same = comparable(bun) === comparable(rust);
  if (!same) problems.push(`${name}\n  bun:  ${comparable(bun)}\n  rust: ${comparable(rust)}`);
  if (handler(bun)) problems.push(`${name}: the Bun baseline was answered in Rust`);
  if ((handler(rust) === "session" ? "rust" : "bun") !== by) problems.push(`${name}: expected ${by} to answer the Rust host`);
  if (server && (axum.status !== bun.status || axum.body !== bun.body)) problems.push(`${name}: mso-server answered ${axum.status} ${axum.body}`);
  if (signedIn !== undefined && JSON.parse(bun.body).authenticated !== signedIn) problems.push(`${name}: Bun answered ${bun.body}, so the case proves nothing`);
  rows.push({ name, status: bun.status, signedIn: bun.status === 200 && bun.body ? JSON.parse(bun.body).authenticated : null, by, same });
}

// Compare the development server directly. The installed shell still proxies status.
async function compareStatus(port) {
  const viewer = cookie(session({ device_id: device(3) })).headers;
  const other = session({}, SECRET + "-other");
  const fields = ["content-type", "cache-control", "x-content-type-options", "allow"];
  const snapshot = r => JSON.stringify([r.status, r.body, ...fields.map(k => r.headers[k])]);
  for (const [name, headers, expected, suffix = "", method = "GET", by = "rust"] of [
    ["anonymous", {}, 401],
    ["revoked", cookie(session({ device_id: device(4) })).headers, 401],
    ["expired", cookie(session({ expires_at: 1 })).headers, 401],
    ["owner", cookie(session()).headers, 200],
    ["operator", cookie(session({ device_id: device(2) })).headers, 200],
    ["viewer", viewer, 200],
    ["slash", viewer, 200, "/"],
    ["private", { ...viewer, "X-Forwarded-Host": "DEMO.TS.NET", "X-Forwarded-For": "192.0.2.3" }, 200, "?verbose=1"],
    ["tailnet", { ...viewer, "X-Forwarded-Host": "demo-tailnet:443" }, 200],
    ["proxy IP", { ...viewer, "X-Forwarded-For": "192.0.2.3" }, 200],
    ["proxy TLS", { ...viewer, "X-Forwarded-Proto": "https" }, 200],
    ["HEAD", viewer, 200, "", "HEAD"],
    ["method", { "Sec-Fetch-Site": "same-origin" }, 405, "", "POST"],
    ["cross-site", { "Sec-Fetch-Site": "cross-site" }, 403, "", "POST"],
    ["unverified", cookie(other).headers, 401, "/?fresh=1", "GET", "bun"],
    ["second cookie", { Cookie: `__Host-session=${other}; session=${session()}`, "X-Forwarded-Proto": "https" }, 200, "", "GET", "bun"],
  ]) {
    const [bun, rust] = await Promise.all([port, ports.server].map(p => send(p, "/api/status" + suffix, { headers, method })));
    const same = snapshot(bun) === snapshot(rust);
    if (!same || bun.status !== expected || handler(rust) !== (by === "rust" ? "status" : null)) {
      problems.push(`status ${name}: Bun ${snapshot(bun)} vs server ${snapshot(rust)} (${handler(rust)})`);
    }
    rows.push({ name: "status " + name, status: bun.status, by, same });
  }
}

async function compareSessions() {
  const yes = { signedIn: true }; const no = { signedIn: false }; const viaBun = { signedIn: false, by: "bun" };
  for (const [role, n] of [["owner", 1], ["operator", 2], ["viewer", 3]]) await compare(`signed in as ${role}`, cookie(session({ device_id: device(n) })), yes);
  await compare("signed in with the plain cookie name", cookie(session(), "session"), yes);
  await compare("query string", cookie(session()), { ...yes, target: `${ME}?fresh=1` });
  await compare("a refused cookie before a good one", { headers: { Cookie: `__Host-session=${session({ expires_at: 1 })}; session=${session()}` } }, yes);
  await compare("an unverified cookie before a good one", { headers: { Cookie: `__Host-session=junk.junk; session=${session()}` } }, { ...yes, by: "bun" });
  await compare("percent-encoded token", cookie(session().replaceAll(".", "%2E")), yes);
  await compare("no cookie", {}, no);
  await compare("another cookie", cookie("dark", "theme"), no);
  await compare("empty session", cookie(""), viaBun);
  await compare("bearer token only", { headers: { Authorization: `Bearer ${session()}` } }, no);
  await compare("forged approval headers", { headers: { "X-MSO-Native-Authorized": ME, "X-MSO-Native-Route": "/api/v1/sys/stats" } }, no);
  await compare("not a token", cookie("fixture"), viaBun);
  await compare("three parts", cookie(`${session()}.x`), viaBun);
  for (const [name, change] of Object.entries({
    "expired": { expires_at: Date.now() - 1 }, "expiry that is text": { expires_at: "later" }, "signed-out device": { device_id: device(4) },
    "unknown device": { device_id: device(9) }, "issued before approval": { issued_at: 1 }, "old cookie epoch": { cookie_epoch: "fixture-epoch-9999" },
    "another cookie scope": { cookie_scope: "domain:example.com" }, "no device": { device_id: undefined }, "a role claimed in the token": { device_id: device(9), role: "owner" },
  })) await compare(name, cookie(session(change)), no);
  const [payload, signature] = session().split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), device_id: device(2) })).toString("base64url");
  await compare("signed with another secret", cookie(session({}, `${SECRET}-other`)), viaBun);
  await compare("changed payload", cookie(`${forged}.${signature}`), viaBun);
  await compare("cut signature", cookie(`${payload}.${signature.slice(0, -1)}`), viaBun);
  await compare("no signature", cookie(`${payload}.`), viaBun);
  await compare("capture session that Bun never opened", cookie(session({ device_id: `ephemeral-viewer-${"0".repeat(32)}`, expires_at: Date.now() + 60_000, ephemeral_viewer: true })), viaBun);
}

async function compareRequests() {
  const good = `__Host-session=${session()}`;
  const bun = { by: "bun", server: false };
  await compare("HEAD", { method: "HEAD", headers: { Cookie: good } }, bun);
  await compare("POST same origin", { method: "POST", headers: { Cookie: good, "Sec-Fetch-Site": "same-origin", "Content-Length": "0" } }, bun);
  await compare("POST cross site", { method: "POST", headers: { Cookie: good, "Sec-Fetch-Site": "cross-site", "Content-Length": "0" } }, bun);
  await compare("trailing slash", { headers: { Cookie: good } }, { ...bun, target: `${ME}/` });
  await compare("another host name", { headers: { Cookie: good, Host: "app.example.com" } }, { by: "bun" });
  await compare("loopback host name", { headers: { Cookie: good, Host: "127.0.0.1:4174" } }, { signedIn: true });
}

async function compareLiveChanges() {
  const token = cookie(session());
  const approved = JSON.parse(original).approved;
  const owner = (change) => ({ approved: { ...approved, [device(1)]: { ...approved[device(1)], ...change } } });
  writeStore(owner({ role: "viewer" })); await compare("role lowered a moment ago", token, { signedIn: true });
  writeStore(owner({ label: "Renamed · <script>" })); await compare("device renamed", token, { signedIn: true });
  writeStore(owner({ sessionsRevokedAt: Date.now() })); await compare("signed out a moment ago", token, { signedIn: false });
  writeStore({ approved: {} }); await compare("device removed", token, { signedIn: false });
  for (const text of ["{", "[]", JSON.stringify({ approved: [] })]) { writeStore(text); await compare(`corrupt store ${text}`, token, { by: "bun" }); }
  writeStore(original);
  await compare("store restored", token, { signedIn: true });
  // Bun starts a new session policy here, which signs everyone out. Rust must not read around it.
  writeStore({ sessionPolicy: undefined });
  const first = await send(ports.viaRust, ME, token);
  const policy = JSON.parse(readFileSync(storeFile, "utf8")).sessionPolicy;
  if (handler(first) || JSON.parse(first.body).authenticated || !policy?.epoch) problems.push("a store without a policy was not left to Bun");
  await compare("after Bun started a new policy", token, { signedIn: false });
  await compare("signed in under the new policy", cookie(session({ cookie_epoch: policy.epoch })), { signedIn: true });
  writeStore(original);
}

/** The settings file can change before Bun restarts; until then Bun's secret counts. */
async function compareSettings() {
  const settings = readFileSync(envFile, "utf8");
  const token = cookie(session());
  const others = { "secret changed in the file": settings.replace(SECRET, `${SECRET}-new`), "no secret in the file": "\n", "secret twice": `${settings}\nOS_SESSION_SECRET=x\n` };
  for (const [name, text] of Object.entries(others)) { writeFileSync(envFile, text); await compare(name, token, { signedIn: true, by: "bun", server: false }); }
  writeFileSync(envFile, settings);
  await compare("settings restored", token, { signedIn: true });
}

async function timeBoth() {
  const token = cookie(session());
  const time = async (port) => {
    const times = [];
    for (let n = 0; n < 200; n += 1) { const from = performance.now(); await send(port, ME, token); times.push(performance.now() - from); }
    return Number(times.sort((a, b) => a - b)[100].toFixed(2));
  };
  return { medianMsViaBun: await time(ports.viaBun), medianMsInRust: await time(ports.viaRust) };
}

let withoutBun = null; let timing = null;
try {
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "assets/index.html"), "<!doctype html><title>fixture</title>");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  original = readFileSync(storeFile, "utf8");
  const settings = { OS_SESSION_SECRET: SECRET, OS_PUBLIC_ORIGIN: "https://mso.example.com",
    USER: "fixture-user", OS_FS_READ_ROOTS: " ~ :~/a/../b/::relative/../path: ~/b/ ", OS_FS_WRITE_ROOTS: "  " };
  writeFileSync(envFile, Object.entries(settings).map(([name, value]) => `${name}=${value}\n`).join(""), { mode: 0o600 });
  const bunPort = await freePort();
  ports = { viaBun: await freePort(), viaRust: await freePort(), server: await freePort() };
  const origin = `http://127.0.0.1:${bunPort}`;
  const bun = spawn("bun", ["scripts/server.mjs", "--hostname", "127.0.0.1", "--port", String(bunPort)], {
    cwd: root, stdio: "ignore", env: { PATH: process.env.PATH, HOME: home, LANG: "C.UTF-8", NODE_ENV: "production", ...settings },
  });
  children.push(bun);
  const host = ["--assets", path.join(dir, "assets"), "--api-origin", origin, "--session-env", envFile];
  start(bin("mso-shell-host"), [...host, "--port", String(ports.viaBun), "--no-native-session"]);
  start(bin("mso-shell-host"), [...host, "--port", String(ports.viaRust)]);
  start(bin("mso-server"), [], { MSO_SERVER_PORT: String(ports.server), MSO_BUN_ORIGIN: origin, ...settings });
  await ready(bunPort, "/api/health");
  await Promise.all([ready(ports.viaBun, "/healthz"), ready(ports.viaRust, "/healthz"), ready(ports.server, "/api/health")]);

  await compareStatus(bunPort);
  await compareSessions();
  await compareRequests();
  await compareLiveChanges();
  await compareSettings();
  timing = await timeBoth();
  bun.kill("SIGKILL");
  await new Promise((resolve) => bun.once("exit", resolve));
  const available = await send(ports.server, "/api/status", cookie(session()));
  const uncertain = await send(ports.server, "/api/status", cookie("invalid"));
  if (available.status !== 200 || handler(available) !== "status" || uncertain.status !== 502 || handler(uncertain)) {
    problems.push("status without Bun must serve known sessions and fail closed for uncertain ones");
  }
  const [viaBun, viaRust] = await Promise.all([ports.viaBun, ports.viaRust].map((port) => send(port, ME, cookie(session()))));
  withoutBun = { viaBun: `${viaBun.status} ${viaBun.body}`, viaRust: `${viaRust.status} ${viaRust.body}` };
} catch (error) {
  problems.push(error instanceof Error ? error.message : String(error));
} finally {
  for (const child of children) child.kill("SIGKILL");
  rmSync(dir, { recursive: true, force: true });
}

const same = rows.filter((row) => row.same).length;
const inRust = rows.filter((row) => row.by === "rust").length;
if (process.argv.includes("--json")) console.log(JSON.stringify({ ok: problems.length === 0, rows, timing, withoutBun, problems }, null, 2));
else {
  console.log(`${same}/${rows.length} identical (status, headers, body): ${inRust} answered in Rust, ${rows.length - inRust} passed on to Bun`);
  console.log(`timing: ${JSON.stringify(timing)}`);
  console.log(`expected difference without Bun: ${JSON.stringify(withoutBun)}`);
  for (const line of problems) console.log(`DIFFERENT: ${line}`);
}
process.exit(problems.length ? 1 : 0);
