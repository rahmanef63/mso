#!/usr/bin/env node
// Shadow comparison for the host metrics group (docs/RUST-PORT.md, "Porting one route
// group"). Starts Bun on a synthetic home, one shell host that forwards to it, one that
// answers in Rust, and the replacement server. Sends each of them the same requests and
// exits 1 on a difference. Loopback only; it never reads the real ~/.mso.
//
//   cargo build --release -p mso-shell-host -p mso-server   (in rust-shell/)
//   bun scripts/rust-port-compare-sys.mjs [--rounds 20] [--json]
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, comparable, device, freePort, ready, send, sendHead, session, startOddProcesses } from "./lib/rust-port-shadow.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const bin = (name) => path.join(root, "rust-shell/target/release", name);
const option = (name, fallback) => (process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : fallback);
const rounds = Number(option("--rounds", "20"));
const STATS = "/api/v1/sys/stats";
const PROCESSES = "/api/v1/sys/processes";

const home = mkdtempSync(path.join(tmpdir(), "mso-port-sys-"));
const children = [];
function start(command, args, env = {}) {
  const child = spawn(command, args, {
    cwd: root, stdio: ["ignore", "ignore", "inherit"],
    env: { PATH: process.env.PATH, HOME: path.join(home, "home"), LANG: "C.UTF-8", NODE_ENV: "production", ...env },
  });
  children.push(child);
  return child;
}

const problems = [];
const report = { rounds, refusals: [], stats: {}, processes: {}, expectedDifferences: [] };

async function compareRefusals(ports) {
  const cookie = (value, name = "__Host-session") => ({ headers: { Cookie: `${name}=${value}` } });
  const cases = {
    "no cookie": {},
    "empty session": cookie(""),
    "unrelated cookie": cookie("dark", "theme"),
    "not a token": cookie("fixture"),
    "wrong signature": cookie(session({}, `${SECRET}-other`)),
    "expired": cookie(session({ expires_at: Date.now() - 1 })),
    "signed-out device": cookie(session({ device_id: device(4) })),
    "unknown device": cookie(session({ device_id: device(9) })),
    "issued before approval": cookie(session({ issued_at: 1 })),
    "old cookie epoch": cookie(session({ cookie_epoch: "fixture-epoch-9999" })),
    "no device": cookie(session({ device_id: undefined })),
    "bearer token only": { headers: { Authorization: `Bearer ${session()}` } },
    "forged approval header": { headers: { "X-MSO-Native-Authorized": STATS, "X-MSO-Native-Route": STATS } },
    "POST same origin": { method: "POST", headers: { Cookie: `__Host-session=${session()}`, "Sec-Fetch-Site": "same-origin", "Content-Length": "0" } },
    "POST cross site": { method: "POST", headers: { Cookie: `__Host-session=${session()}`, "Sec-Fetch-Site": "cross-site", "Content-Length": "0" } },
    "HEAD": { method: "HEAD", headers: { Cookie: `__Host-session=${session()}` } },
  };
  for (const target of [STATS, PROCESSES]) {
    for (const [name, options] of Object.entries(cases)) {
      const [bun, rust, server] = await Promise.all([ports.viaBun, ports.viaRust, ports.server].map((port) => (options.method === "HEAD" ? sendHead : send)(port, target, options)));
      const same = comparable(bun) === comparable(rust);
      // The replacement server has no CSRF or proxy layer yet, so only its refusal counts.
      if (server.status < 400) problems.push(`${name} ${target}: mso-server answered ${server.status}`);
      if (bun.status < 400) problems.push(`${name} ${target}: Bun answered ${bun.status}, so the case proves nothing`);
      if (!same) problems.push(`${name} ${target}\n  bun:  ${comparable(bun)}\n  rust: ${comparable(rust)}`);
      report.refusals.push({ name, target, status: bun.status, same });
    }
  }
}

async function allowed(ports, target, options) {
  const [bun, rust, server] = await Promise.all([ports.viaBun, ports.viaRust, ports.server].map((port) => send(port, target, options)));
  for (const [name, reply] of Object.entries({ bun, rust, server })) {
    if (reply.status !== 200) throw new Error(`${name} answered ${reply.status} for ${target}: ${reply.body}`);
  }
  if (bun.headers["x-mso-native-handler"]) problems.push("the Bun baseline was answered in Rust");
  if (!rust.headers["x-mso-native-handler"]) problems.push("the Rust host forwarded to Bun");
  const shape = (reply) => comparable({ ...reply, headers: { ...reply.headers, "content-length": "" }, body: "" });
  if (shape(bun) !== shape(rust)) problems.push(`${target} headers\n  bun:  ${shape(bun)}\n  rust: ${shape(rust)}`);
  return [bun, rust, server].map((reply) => JSON.parse(reply.body));
}

const keysOf = (value) => JSON.stringify(value, (key, inner) => (typeof inner === "number" || typeof inner === "string" ? typeof inner : inner));

async function compareStats(ports, cookie) {
  const spread = { cpuPct: 0, memBytes: 0, diskBytes: 0, uptimeMs: 0, netBytesPerSecond: 0 };
  const cpuSeen = [100, 0];
  for (let round = 0; round < rounds; round += 1) {
    const [bun, ...others] = await allowed(ports, STATS, { headers: { Cookie: cookie } });
    cpuSeen[0] = Math.min(cpuSeen[0], bun.cpu.pct);
    cpuSeen[1] = Math.max(cpuSeen[1], bun.cpu.pct);
    for (const rust of others) {
      if (keysOf(bun) !== keysOf(rust)) problems.push(`stats keys or order: ${JSON.stringify(rust)}`);
      if (bun.cpu.cores !== rust.cpu.cores || bun.mem.total !== rust.mem.total || bun.disk.total !== rust.disk.total) problems.push(`stats totals: ${JSON.stringify([bun, rust])}`);
      if (!Number.isInteger(rust.cpu.pct)) problems.push(`cpu.pct is not whole: ${rust.cpu.pct}`);
      const gap = (key, a, b) => { spread[key] = Math.max(spread[key], Math.abs(a - b)); };
      gap("cpuPct", bun.cpu.pct, rust.cpu.pct);
      gap("memBytes", bun.mem.used, rust.mem.used);
      gap("diskBytes", bun.disk.used, rust.disk.used);
      gap("uptimeMs", bun.uptime, rust.uptime);
      gap("netBytesPerSecond", Math.max(bun.net.rx, bun.net.tx), Math.max(rust.net.rx, rust.net.tx));
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  // The runtimes sample a few milliseconds apart, so moving values get a margin.
  if (spread.cpuPct > 10) problems.push(`cpu.pct differs by ${spread.cpuPct} points`);
  if (spread.memBytes > 128 * 1024 ** 2) problems.push(`mem.used differs by ${spread.memBytes} bytes`);
  if (spread.diskBytes > 64 * 1024 ** 2) problems.push(`disk.used differs by ${spread.diskBytes} bytes`);
  if (spread.uptimeMs > 1000) problems.push(`uptime differs by ${spread.uptimeMs} ms`);
  report.stats = { cpuPctFromBun: cpuSeen, largestDifference: spread };
}

async function compareProcesses(ports, cookie) {
  let rows = 0; let identical = 0; let orderChecked = 0; let psRows = 0;
  const seen = new Set();
  for (let round = 0; round < rounds; round += 1) {
    const [bun, ...others] = await allowed(ports, PROCESSES, { headers: { Cookie: cookie } });
    const own = bun.filter((row) => row.name !== "ps");
    psRows += bun.length - own.length;
    for (const rust of others) {
      if (rust.length > 40) problems.push(`${rust.length} rows`);
      if (rust.length && Object.keys(rust[0]).join() !== "pid,name,cpu,mem,status") problems.push(`process keys: ${Object.keys(rust[0])}`);
      const byPid = new Map(rust.map((row) => [row.pid, row]));
      for (const row of own) {
        const match = byPid.get(row.pid);
        // A row at the cutoff can swap with an equally idle one, and a process can exit.
        if (!match) { if (row.cpu > 0.2) problems.push(`missing in Rust: ${JSON.stringify(row)}`); continue; }
        rows += 1;
        seen.add(row.name);
        // Between two reads a process can change state, use CPU or allocate.
        const flags = (status) => status.slice(1);
        if (match.name !== row.name || flags(match.status) !== flags(row.status) || Math.abs(match.cpu - row.cpu) > Math.max(1, row.cpu * 0.03) || Math.abs(match.mem - row.mem) > 16) {
          problems.push(`process differs\n  bun:  ${JSON.stringify(row)}\n  rust: ${JSON.stringify(match)}`);
        } else if (JSON.stringify(match) === JSON.stringify(row)) identical += 1;
      }
      if (rust.some((row, index) => index > 0 && rust[index - 1].cpu < row.cpu)) problems.push("Rust rows are not sorted by CPU");
      orderChecked += 1;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  for (const name of ["a b (x)", "quote\"back\\", "héllo", "ctl?x", "zombie parent x"]) {
    if (!seen.has(name)) problems.push(`the process named ${JSON.stringify(name)} was never compared`);
  }
  report.processes = { rowsCompared: rows, byteIdentical: identical, listsChecked: orderChecked, namesSeen: seen.size };
  if (psRows) report.expectedDifferences.push(`Bun listed its own ps child ${psRows} times; Rust starts no child process`);
}

async function compareRoles(ports) {
  for (const [role, n] of [["owner", 1], ["operator", 2], ["viewer", 3]]) {
    for (const target of [STATS, PROCESSES]) await allowed(ports, target, { headers: { Cookie: `session=${session({ device_id: device(n) })}` } });
    report.roles = [...(report.roles ?? []), role];
  }
  // An invalid cookie in front of a valid one, and a query string, change nothing.
  await allowed(ports, `${PROCESSES}?limit=3`, { headers: { Cookie: `__Host-session=junk; session=${session()}` } });
}

async function compareWithoutBun(ports, bun) {
  bun.kill("SIGKILL");
  await new Promise((resolve) => bun.once("exit", resolve));
  const options = { headers: { Cookie: `__Host-session=${session()}` } };
  const replies = await Promise.all([ports.viaBun, ports.viaRust, ports.server].map((port) => send(port, STATS, options)));
  if (replies.some((reply) => reply.status < 500)) problems.push(`Bun is down but an answer came back: ${replies.map((reply) => reply.status)}`);
  report.withoutBun = { viaBun: `${replies[0].status} ${replies[0].body}`, viaRust: `${replies[1].status} ${replies[1].body}` };
}

try {
  mkdirSync(path.join(home, "assets"));
  writeFileSync(path.join(home, "assets/index.html"), "<!doctype html><title>fixture</title>");
  execFileSync(bin("mso-fixture-home"), [path.join(home, "home")], { stdio: "ignore" });
  const [bunPort, viaBun, viaRust, server] = [await freePort(), await freePort(), await freePort(), await freePort()];
  const ports = { viaBun, viaRust, server };
  const origin = `http://127.0.0.1:${bunPort}`;
  const bun = start("bun", ["scripts/server.mjs", "--hostname", "127.0.0.1", "--port", String(bunPort)], { OS_SESSION_SECRET: SECRET });
  const host = ["--assets", path.join(home, "assets"), "--api-origin", origin];
  start(bin("mso-shell-host"), [...host, "--port", String(viaBun), "--no-native-metrics"]);
  start(bin("mso-shell-host"), [...host, "--port", String(viaRust)]);
  start(bin("mso-server"), [], { MSO_SERVER_PORT: String(server), MSO_BUN_ORIGIN: origin });
  await ready(bunPort, "/api/health");
  await Promise.all([ready(viaBun, "/healthz"), ready(viaRust, "/healthz"), ready(server, "/api/health")]);

  const cookie = `__Host-session=${session()}`;
  await compareRefusals(ports);
  await compareRoles(ports);
  startOddProcesses(home, start);
  await new Promise((resolve) => setTimeout(resolve, 4000));
  await compareStats(ports, cookie);
  await compareProcesses(ports, cookie);
  await compareWithoutBun(ports, bun);
} catch (error) {
  problems.push(error instanceof Error ? error.message : String(error));
} finally {
  for (const child of children) child.kill("SIGKILL");
  rmSync(home, { recursive: true, force: true });
}

if (process.argv.includes("--json")) console.log(JSON.stringify({ ok: problems.length === 0, ...report, problems }, null, 2));
else {
  console.log(`refusals: ${report.refusals.filter((row) => row.same).length}/${report.refusals.length} identical (status, headers, body)`);
  console.log(`stats: ${JSON.stringify(report.stats)}`);
  console.log(`processes: ${JSON.stringify(report.processes)}`);
  console.log(`without Bun: ${JSON.stringify(report.withoutBun ?? null)}`);
  for (const line of report.expectedDifferences) console.log(`expected: ${line}`);
  for (const line of [...new Set(problems)]) console.log(`DIFFERENT: ${line}`);
}
process.exit(problems.length ? 1 : 0);
