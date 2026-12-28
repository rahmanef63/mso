#!/usr/bin/env node
// Shadow comparison for GET /api/v1/fs/read, usage, list, search and raw (docs/RUST-PORT.md, "Porting
// one route group"). Starts Bun on a synthetic home, one shell host that forwards to it, one
// that reads files in Rust, and the replacement server. Sends each of them the same requests,
// refusals above all, and exits 1 on a difference. Loopback only; it never reads the real
// ~/.mso, and no fixture holds a real credential.
//
//   cargo build --release -p mso-shell-host -p mso-server   (in rust-shell/)
//   bun scripts/rust-port-compare-files.mjs [--json]
import { execFileSync, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { fileCases, inProc } from "./lib/rust-port-file-cases.mjs";
import { compareRaw } from "./lib/rust-port-raw-compare.mjs";
import { SECRET, around, comparable, device, freePort, inTurn, ready, send, sendHead, session } from "./lib/rust-port-shadow.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (name) => path.join(root, "rust-shell/target/release", name);
const READ = "/api/v1/fs/read";
const USAGE = "/api/v1/fs/usage";
const LIST = "/api/v1/fs/list";
const SEARCH = "/api/v1/fs/search";
const dir = mkdtempSync(path.join(tmpdir(), "mso-port-files-"));
const home = path.join(dir, "home");
const { at, writeTree, paths, QUERIES, FOLDER_NAMES, SEARCHES, QUERY_STRINGS } = fileCases(home, root);
const problems = [];
const rows = [];
let children = [];
let ports;
let label = "";

// Every device may read 60 files and list 30 folders a minute, and a case costs three, so each case has its own.
const reader = (n) => `f1c70000-0000-4000-8000-0000001${String(n).padStart(5, "0")}`;
let readers = 0;
const cookie = (value) => ({ Cookie: `__Host-session=${value}` });
const nextReader = () => cookie(session({ device_id: reader(readers++) }));

/** Axum refuses these targets itself; both shell hosts treat them alike. */
const HOST_ONLY = new Set(["fragment", "raw quotes", "longer than the host takes"]);

const handler = (reply) => reply.headers["x-mso-native-handler"] ?? null;
/** Other processes write to the disk between two answers, so a little movement is no difference. */
const used = (reply) => Number(/^\{"used":(\d+),"total":/.exec(reply.body)?.[1]);
const settle = (reply, bun) => (Math.abs(used(reply) - used(bun)) < 1e9 ? { ...reply, body: reply.body.replace(/\d+/, String(used(bun))) } : reply);
const short = (text) => (text.length > 400 ? `${text.slice(0, 400)}… (${text.length})` : text);

async function compare(name, target, options = {}, { by = "rust", server = true, status } = {}) {
  const request = { ...options, headers: { ...(options.headers ?? nextReader()) } };
  const ask = request.method === "HEAD" ? sendHead : send;
  let bun, rust, axum, same;
  // Other processes may write to a folder between two answers. A real difference is there each time.
  for (let attempt = 0; attempt < 3 && !same; attempt += 1) {
    const replies = await inTurn([ports.viaBun, ports.viaRust, ports.server], (port) => ask(port, target, request), by === "bun" && /list|search/.test(target));
    [bun, rust, axum] = replies.map((reply) => settle(reply, replies[0]));
    same = comparable(bun) === comparable(rust) && (!server || axum.body === bun.body);
  }
  same = comparable(bun) === comparable(rust);
  const where = `[${label}] ${target.split("?")[0]} ${name}`;
  if (!same) problems.push([where, ...around(comparable(bun), comparable(rust))].join("\n  "));
  if (handler(bun)) problems.push(`${where}: the Bun baseline was answered in Rust`);
  const answered = handler(rust) === "fs_files" ? "rust" : "bun";
  if (by !== "any" && answered !== by) problems.push(`${where}: expected ${by} to answer the Rust host`);
  if (server && (axum.status !== bun.status || axum.body !== bun.body)) problems.push(`${where}: mso-server answered ${axum.status} ${short(axum.body)}`);
  if (status && bun.status !== status) problems.push(`${where}: Bun answered ${bun.status}, so the case proves nothing`);
  rows.push({ settings: label, route: target.split("?")[0], name, status: bun.status, reply: bun.status === 200 ? undefined : bun.body, by: answered, same });
}

async function comparePaths(by = "rust") {
  for (const route of [READ, USAGE, LIST, SEARCH]) {
    for (const [name, value] of Object.entries(paths())) {
      await compare(name, `${route}?${route === SEARCH ? "q=o&root" : "path"}=${encodeURIComponent(value)}`, {}, { by: inProc(value) ? "bun" : name === "app/limit.txt" ? "any" : by });
    }
  }
}

async function compareFolders() {
  for (const name of FOLDER_NAMES) await compare(name, `${LIST}?path=${encodeURIComponent(`~/projects/${name}`)}`);
  for (const [q, from] of SEARCHES) {
    const query = new URLSearchParams({ q, ...(from === undefined ? {} : { root: from }) });
    await compare(JSON.stringify([q.slice(0, 40), from]), `${SEARCH}?${query}`);
  }
  for (const query of QUERY_STRINGS) await compare(JSON.stringify(query), SEARCH + query);
}

async function compareRequests() {
  for (const route of [READ, USAGE, LIST, SEARCH]) {
    for (const [name, query] of Object.entries(QUERIES)) await compare(name, route + query, {}, { by: HOST_ONLY.has(name) ? "any" : "rust", server: !HOST_ONLY.has(name) });
    const good = `${route}?${{ [LIST]: "path=~/projects/app", [SEARCH]: "q=app" }[route] ?? "path=~/projects/app/readme.txt"}`;
    for (const [name, headers] of Object.entries({
      "no cookie": {}, "another cookie": { Cookie: "theme=dark" }, "empty session": cookie(""), "not a token": cookie("fixture"), "another secret": cookie(session({}, `${SECRET}-other`)),
      "expired": cookie(session({ expires_at: Date.now() - 1 })), "signed-out device": cookie(session({ device_id: device(4) })), "unknown device": cookie(session({ device_id: device(9) })),
      "issued before approval": cookie(session({ issued_at: 1 })), "old cookie epoch": cookie(session({ cookie_epoch: "fixture-epoch-9999" })), "bearer token only": { Authorization: `Bearer ${session()}` },
      "forged grant": { "X-MSO-Native-Files": route, "X-MSO-Native-Files-Policy": "home=%2F&cwd=%2F&root=%2F" },
    })) await compare(name, good, { headers }, { status: 401 });
    for (const [role, n] of [["owner", 1], ["operator", 2], ["viewer", 3]]) await compare(`signed in as ${role}`, good, { headers: cookie(session({ device_id: device(n) })) }, { status: 200 });
    await compare("a space before =", good, { headers: { Cookie: `__Host-session =${session()}` } });
    await compare("range", good, { headers: { ...nextReader(), Range: "bytes=0-1" } });
    await compare("HEAD", good, { method: "HEAD" }, { by: "bun", server: false });
    await compare("POST", good, { method: "POST", headers: { ...nextReader(), "Sec-Fetch-Site": "same-origin", "Content-Length": "0" } }, { by: "bun", server: false });
    await compare("trailing slash", good.replace("?", "/?"), {}, { by: "bun", server: false });
  }
}

/** Bun and Rust spend one budget: 60 reads a minute for each device. */
async function compareLimit() {
  const headers = nextReader();
  const good = `${READ}?path=~/projects/app/readme.txt`;
  const allowed = [];
  for (let n = 0; n < 60; n += 1) allowed.push((await send([ports.viaBun, ports.viaRust, ports.server][n % 3], good, { headers })).status);
  if (allowed.some((status) => status !== 200)) problems.push(`the first 60 reads were not all allowed: ${allowed}`);
  await compare("read 61 to 63", good, { headers }, { status: 429 });
  await compare("a refused path after the limit", `${READ}?path=/etc/passwd`, { headers }, { status: 429 });
  await compare("usage after the limit", `${USAGE}?path=~/projects`, { headers }, { status: 200 });
  const scans = [];
  for (let n = 0; n < 30; n += 1) scans.push((await send([ports.viaBun, ports.viaRust, ports.server][n % 3], n % 2 ? `${LIST}?path=~/projects/app` : `${SEARCH}?q=app`, { headers })).status);
  if (scans.some((status) => status !== 200)) problems.push(`the first 30 scans were not all allowed: ${scans}`);
  await compare("scan 31 to 33", `${LIST}?path=~/projects/app`, { headers }, { status: 429 });
  await compare("a refused folder after the limit", `${LIST}?path=/etc`, { headers }, { status: 429 });
  await compare("a search after the limit", `${SEARCH}?q=app`, { headers }, { status: 429 });
  const log = [".mso/audit.log", ".mso/audit.jsonl"].map(at).find((file) => existsSync(file));
  await new Promise((resolve) => setTimeout(resolve, 1000)); // Bun appends the lines in the background.
  const refused = log ? readFileSync(log, "utf8").split("\n").filter((line) => line.includes("rate-limited")).length : 0;
  if (refused !== 6) problems.push(`expected 6 audit lines for the refused reads, found ${refused}`);
}

const raw = () => ({ ports, paths: paths(), at, nextReader, label, problems, rows });

async function withServers(name, env, run) {
  label = name;
  readers = 0; // Bun counts reads in memory, so a new process starts afresh.
  const bunPort = await freePort();
  ports = { bun: bunPort, viaBun: await freePort(), viaRust: await freePort(), server: await freePort() };
  const origin = `http://127.0.0.1:${bunPort}`;
  const settings = { OS_SESSION_SECRET: SECRET, OS_PUBLIC_ORIGIN: "https://mso.example.com", ...env };
  const start = (command, args, cwd, own = {}) => children.push(spawn(command, args, {
    cwd, stdio: "ignore", env: { PATH: process.env.PATH, HOME: home, LANG: "C.UTF-8", NODE_ENV: "production", ...own },
  }));
  start("bun", ["scripts/server.mjs", "--hostname", "127.0.0.1", "--port", String(bunPort)], root, settings);
  const host = ["--assets", path.join(dir, "assets"), "--api-origin", origin];
  start(bin("mso-shell-host"), [...host, "--port", String(ports.viaBun), "--no-native-files"], dir);
  start(bin("mso-shell-host"), [...host, "--port", String(ports.viaRust)], dir);
  start(bin("mso-server"), [], dir, { MSO_SERVER_PORT: String(ports.server), MSO_BUN_ORIGIN: origin });
  try {
    await ready(bunPort, "/api/health");
    await Promise.all([ready(ports.viaBun, "/healthz"), ready(ports.viaRust, "/healthz"), ready(ports.server, "/api/health")]);
    await run();
  } finally {
    for (const child of children) child.kill("SIGKILL");
    children = [];
  }
}

async function timeBoth() {
  const time = async (port) => {
    const times = [];
    for (let n = 0; n < 50; n += 1) { const headers = nextReader(); const from = performance.now(); await send(port, `${READ}?path=~/projects/app/noise.bin`, { headers }); times.push(performance.now() - from); }
    return Number(times.sort((a, b) => a - b)[25].toFixed(2));
  };
  return { medianMsViaBun: await time(ports.viaBun), medianMsInRust: await time(ports.viaRust) };
}

let timing = null;
let socket = null;
try {
  mkdirSync(path.join(dir, "assets"));
  writeFileSync(path.join(dir, "assets/index.html"), "<!doctype html><title>fixture</title>");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  const storeFile = at(".mso/auth-devices.json");
  const store = JSON.parse(readFileSync(storeFile, "utf8"));
  for (let n = 0; n < 1500; n += 1) store.approved[reader(n)] = store.approved[device(1)];
  writeFileSync(storeFile, JSON.stringify(store), { mode: 0o600 });
  writeTree();
  socket = createServer();
  await new Promise((resolve) => socket.listen(at("projects/app/socket"), resolve));

  await withServers("default roots", {}, async () => { await comparePaths(); await compareFolders(); await compareRequests(); await compareLimit(); await compareRaw(raw()); timing = await timeBoth(); });
  await withServers("home as root", { OS_FS_READ_ROOTS: "~" }, async () => { await comparePaths(); await compareRaw(raw()); });
  await withServers("everything", { OS_FS_READ_ROOTS: "/" }, () => comparePaths());
  await withServers("a linked root and a relative one", { OS_FS_READ_ROOTS: ` ~/root-link : package.json:${at("missing")}:~/outside/` }, () => comparePaths());
  await withServers("sensitive files allowed", { OS_FS_READ_ROOTS: "~", OS_FS_ALLOW_SENSITIVE: "1" }, async () => { await comparePaths(); await compareFolders(); await compareRaw(raw()); });
  await withServers("sensitive files allowed, default roots", { OS_FS_ALLOW_SENSITIVE: "1" }, () => comparePaths());
  await withServers("sensitive files not quite allowed", { OS_FS_READ_ROOTS: "~", OS_FS_ALLOW_SENSITIVE: "true" }, () => comparePaths());
  await withServers("relocated store", { OS_FS_READ_ROOTS: "~", OS_AGENT_PROFILES_DIR: at("outside") }, () => comparePaths("bun"));
} catch (error) {
  problems.push(error instanceof Error ? error.stack : String(error));
} finally {
  socket?.close();
  for (const name of ["projects/app/locked", "projects/app/locked.txt", "projects/find/locked-hit"]) if (existsSync(at(name))) chmodSync(at(name), 0o700);
  rmSync(dir, { recursive: true, force: true });
}

const same = rows.filter((row) => row.same).length;
const inRust = rows.filter((row) => row.by === "rust").length;
if (process.argv.includes("--json")) console.log(JSON.stringify({ ok: problems.length === 0, rows, timing, problems }, null, 2));
else {
  console.log(`${same}/${rows.length} identical (status, headers, body): ${inRust} answered in Rust, ${rows.length - inRust} passed on to Bun`);
  const refusals = new Map();
  for (const row of rows) if (row.by === "rust" && row.reply) refusals.set(`${row.status} ${row.reply}`, (refusals.get(`${row.status} ${row.reply}`) ?? 0) + 1);
  for (const [reply, count] of refusals) console.log(`  refused in Rust ${count}x: ${reply}`);
  console.log(`timing: ${JSON.stringify(timing)}`);
  for (const line of problems) console.log(`DIFFERENT: ${line}`);
}
process.exit(problems.length ? 1 : 0);
