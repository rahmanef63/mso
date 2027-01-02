#!/usr/bin/env node
// The paired authority has no HTTP listener. Stop the independent Bun baseline
// before starting it. A synthetic audit file sits outside the fixture HOME.
import assert from "node:assert/strict";
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, constants, fstatSync, openSync, readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { shadowHome, signed } from "./lib/rust-port-home.mjs";
import { snapshot } from "./lib/rust-port-read-check.mjs";
import { freePort, send } from "./lib/rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const main = "https://mso.example.com";
const other = "https://other.test";
const https = { "X-Forwarded-Proto": "HTTPS, http" };
const bad = { "X-Forwarded-Proto": "invalid" };
const method = "OPTIONS";
const probes = [
  [null, 204], ["null", 403], ["bad", 403], [other, 403], [main, 204],
  [main + ":443/a", 204], [main, 204, signed(1)], [main, 204, signed(2)],
  [main, 204, signed(3)], [main, 204, signed(4)],
  [main, 204, { Cookie: "session=bad", Authorization: "Bearer fake" }],
  [null, 204, bad], [main, 204, bad], ["bad", 403, bad],
  ["https://chatgpt.com", 403], ["https://chatgpt.com", 204, https],
  ["https://chat.openai.com", 204, https], ["https://chatgpt.com", 403,
    { ...https, Host: "other.test", "X-Forwarded-Host": "mso.example.com" }],
  ["http://127.0.0.2:8077", 204, { Host: "127.0.0.2:8077" }],
  ["https://[::1]:8443", 204, { ...https, Host: "[::1]:8443" }],
  [other, 500, bad], [other, 500, { "X-Forwarded-Proto": "invalid, https" }],
];
const totals = {};
const nonces = new Set();
let refusals = 0, concurrent = 0;

function audit(file) {
  let fd;
  try {
    fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (err) {
    if (err.code === "ENOENT") return [];
    throw err;
  }
  try {
    const info = fstatSync(fd);
    assert.ok(info.isFile());
    assert.equal(info.mode & 0o777, 0o600);
    return readFileSync(fd, "utf8").trimEnd().split("\n").map(line => {
      const { ts, ...record } = JSON.parse(line);
      assert.equal(new Date(ts).toISOString(), ts);
      return record;
    });
  } finally {
    closeSync(fd);
  }
}
function event(target) {
  return { action: "framework.error", actor: null, ip: null, target, ok: false,
    detail: "TypeError: Invalid URL", meta: { routerKind: "MSO HTTP Router", routeType: "route" } };
}

async function run(port, log, cases, disabled, paired) {
  const rows = [], events = [];
  for (const [i, [origin, status, h]] of cases.entries()) {
    const target = i % 2 ? "/mcp/" : "/mcp";
    const headers = origin ? { Origin: origin, ...h } : h;
    const r = await send(port, target + (i % 3 ? "?test=1" : ""), { method, headers, encoding: "base64" });
    assert.equal(r.status, disabled ? 404 : status, "case " + i);
    const { date, connection, "keep-alive": keep, "content-length": length, "transfer-encoding": transfer,
      "x-mso-native-handler": marker, ...policy } = r.headers;
    assert.equal(marker, paired ? "mcp_preflight" : undefined);
    assert.equal(policy["x-content-type-options"], "nosniff");
    assert.equal(policy["set-cookie"], undefined);
    const csp = policy["content-security-policy"];
    assert.equal(Boolean(csp), target === "/mcp/" && r.status !== 500);
    if (csp) {
      const nonce = csp.match(/'nonce-([^']+)'/)[1];
      assert.ok(!nonces.has(nonce));
      nonces.add(nonce);
      policy["content-security-policy"] = csp.replace(nonce, "<nonce>");
    }
    if (r.status === 500) events.push(event(target));
    assert.deepEqual(audit(log), events);
    rows.push([r.status, r.body, policy]);
    if (paired) totals[r.status] = (totals[r.status] ?? 0) + 1;
  }
  return rows;
}

for (const [settings, cases, disabled] of [
  [{}, probes, false], [{ OS_MCP_ENABLED: "true" }, probes.slice(-4), true],
  [{ NEXT_PUBLIC_OS_DEMO: "1" }, probes.slice(-4), true],
  [{ MSO_DEV: "1" }, [[null, 204], ["http://localhost:4005", 204, { Host: "localhost:4005" }]], false],
  [{ OS_PUBLIC_ORIGIN: undefined }, [[main, 403, https], [other, 500, bad]], false],
  [{ OS_MCP_BROWSER_ORIGINS: "bad," + other + "/path" }, [[other, 204, https], [other, 403]], false],
]) {
  const config = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0", OS_MCP_ENABLED: "1", ...settings };
  const f = shadowHome(config);
  const cwd = join(f.home, "..");
  const control = join(cwd, "control.log"), log = join(cwd, "paired.log");
  const env = { PATH: process.env.PATH, HOME: f.home, NODE_ENV: "production", OS_PUBLIC_ORIGIN: main,
    OS_AUDIT_LOG: log, ...config };
  try {
    // The real Bun route imports a bundled logo on initial load.
    symlinkSync(join(root, "public"), join(cwd, "public"), "dir");
    const bun = await f.start(true, { OS_AUDIT_LOG: control });
    const before = snapshot(f.home);
    const rows = await run(bun.port, control, cases, disabled, false);
    await f.stop(bun.child);
    assert.deepEqual(snapshot(f.home), before);
    const port = await freePort();
    const child = spawn("bun", ["--no-env-file", join(root, "scripts/rust-port-mcp-dev.mjs"), String(port)],
      { cwd, env, stdio: ["ignore", "ignore", "inherit"] });
    try {
      for (let n = 0; n < 100 && child.exitCode === null; ++n) {
        try { await send(port, "/absent"); break; }
        catch { await new Promise(resolve => setTimeout(resolve, 50)); }
      }
      assert.deepEqual(await run(port, log, cases, disabled, true), rows);
      for (const verb of ["GET", "HEAD", "POST", "DELETE", "PUT"]) {
        const r = await send(port, "/mcp", { method: verb, headers: { Origin: other, ...bad } });
        assert.equal(r.status, 404);
        assert.equal(r.headers["x-mso-native-handler"], undefined);
        if (verb !== "HEAD") assert.equal(JSON.parse(r.body).error, "not_ported");
        refusals++;
      }
      for (const target of ["/mcp/extra", "/api/v1/sys/packages", "/oauth/token"]) {
        assert.equal(JSON.parse((await send(port, target, { method })).body).error, "not_ported");
        refusals++;
      }
      assert.deepEqual(audit(log), audit(control));
      if (cases === probes) {
        const calls = Array.from({ length: 18 }, (_, i) => {
          const headers = [{ Origin: main }, { Origin: other }, { Origin: other, ...bad }][i % 3];
          return send(port, "/mcp", { method, headers });
        });
        const results = await Promise.all(calls);
        results.forEach((r, i) => assert.equal(r.status, [204, 403, 500][i % 3]));
        concurrent = calls.length;
        assert.deepEqual(audit(log), [...audit(control), ...Array(6).fill(event("/mcp"))]);
        for (const headers of [{ Origin: [main, other] }, { Origin: "x".repeat(8193) },
          { Host: "camoufox.example.com", Origin: other, ...bad }]) {
          const refused = await send(port, "/mcp", { method, headers });
          assert.equal(refused.status, 502);
          assert.equal(refused.headers["x-mso-native-handler"], undefined);
          refusals++;
        }
        assert.equal((await send(port, "/mcp", { method })).status, 204);
        assert.equal(audit(log).length, audit(control).length + 6);
      }
      assert.deepEqual(snapshot(f.home), before);
    } finally { await f.stop(child); }
  } finally { await f.close(); }
}

const f = shadowHome();
try {
  const log = join(f.home, "../lost.log");
  const env = { PATH: process.env.PATH, HOME: f.home, OS_AUDIT_LOG: log, OS_PUBLIC_ORIGIN: main,
    OS_MCP_ENABLED: "1", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
  const missing = spawnSync(join(root, "rust-shell/target/debug/mso-server"), ["--dev-mcp-preflight"],
    { env, stdio: "ignore", timeout: 2000 });
  assert.ok(missing.status > 0, "missing inherited parent");
  execFileSync("bun", ["--no-env-file", "-e", `
    import assert from "node:assert/strict";
    import { preflightAuthority } from "./scripts/lib/rust-port-preflight.mjs";
    import { serveFrames } from "./scripts/lib/rust-port-channel.mjs";
    const decide = preflightAuthority(4005);
    const input = { id: 1, path: "/mcp", method: "OPTIONS", host: "mso.example.com",
      origin: "https://other.test", proto: "invalid" };
    for (const change of [{ actor: "forged" }, { detail: "forged" }, { cookie: "x" },
      { method: "POST" }, { path: "/mcp?a" }, { id: 2 }]) await assert.rejects(decide({ ...input, ...change }));
    const frame = Buffer.from(JSON.stringify(input) + String.fromCharCode(10));
    await assert.rejects(serveFrames([frame], { write() { throw new Error("lost reply"); } }, decide), /lost reply/);
    await assert.rejects(decide(input));
  `], { cwd: root, env });
  assert.deepEqual(audit(log), [event("/mcp")]);
  symlinkSync(log, log + ".link");
  assert.throws(() => audit(log + ".link"), { code: "ELOOP" });
  // A directory is never a valid audit file. The real best-effort hook
  // preserves the framework error and does not poison the next decision.
  const blocked = spawnSync("bun", ["--no-env-file", "-e", `
    import assert from "node:assert/strict";
    import { preflightAuthority } from "./scripts/lib/rust-port-preflight.mjs";
    const decide = preflightAuthority(4005);
    const input = { id: 1, path: "/mcp", method: "OPTIONS", host: "mso.example.com",
      origin: "https://other.test", proto: "invalid" };
    assert.equal((await decide(input)).kind, "error");
    assert.equal((await decide({ ...input, id: 2, proto: "https" })).kind, "forbidden");
  `], { cwd: root, env: { ...env, OS_AUDIT_LOG: f.home }, encoding: "utf8" });
  assert.equal(blocked.status, 0);
  assert.match(blocked.stderr, /audit.*write failed/);
} finally { await f.close(); }
console.log("Bun vs paired OPTIONS /mcp", totals, { refusals, concurrent, nonces: nonces.size, lostReplyEvents: 1 });
