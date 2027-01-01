#!/usr/bin/env node
// Isolated worker comparison following rust-port-compare-sys.mjs.
// cargo build --locked -p mso-shell-host -p mso-server (in rust-shell)
// node scripts/rust-port-compare-worker.mjs
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { once } from "node:events";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SECRET, freePort, ready, send, sendHead, comparable } from "./lib/rust-port-shadow.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const bin = name => path.join(root, "rust-shell/target/debug", name);
const scratch = mkdtempSync(path.join(tmpdir(), "mso-sw-"));
const assets = path.join(scratch, "assets");
const home = path.join(scratch, "home");
const build = "r7-fixture";
const children = [];
function start(command, args, extra = {}) {
  const child = spawn(command, args, {
    cwd: root, stdio: ["ignore", "ignore", "inherit"],
    env: { PATH: process.env.PATH, HOME: home, NODE_ENV: "production", NEXT_PUBLIC_BUILD_ID: build, ...extra },
  });
  children.push(child);
  return child;
}
async function stop(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exit = once(child, "exit");
  child.kill("SIGTERM");
  await exit;
}
const results = [];
try {
  mkdirSync(assets);
  writeFileSync(path.join(assets, "index.html"), "<!doctype html><title>worker comparison</title>");
  writeFileSync(path.join(assets, "sw.js"), "decoy");
  execFileSync(bin("mso-fixture-home"), [home], { stdio: "ignore" });
  const bun = await freePort();
  const origin = "http://127.0.0.1:" + bun;
  const baseline = start("bun", ["scripts/server.mjs", "--hostname", "127.0.0.1", "--port", String(bun)], { OS_SESSION_SECRET: SECRET });
  await ready(bun, "/api/health");
  const hostPids = new Map();
  const host = async args => {
    const port = await freePort();
    const child = start(bin("mso-shell-host"), ["--assets", assets, "--api-origin", origin, "--port", String(port), ...args]);
    await ready(port, "/healthz");
    hostPids.set(port, child.pid);
    return port;
  };
  const proxy = await host([]);
  const native = await host(["--native-worker-build", build]);
  const server = await freePort();
  start(bin("mso-server"), [], { MSO_SERVER_PORT: String(server), MSO_BUN_ORIGIN: origin });
  await ready(server, "/api/health");
  for (const target of ["/sw.js", "/api/sw", "/sw.js?v=1", "/api/sw?build=ignored"]) {
    for (const method of ["GET", "HEAD"]) {
      const request = method === "GET" ? send : sendHead;
      const [original, forwarded, local, dev] = await Promise.all([bun, proxy, native, server].map(port => request(port, target, { headers: {} })));
      assert.equal(original.status, 200);
      assert.equal(forwarded.headers["x-mso-native-handler"], undefined);
      assert.equal(forwarded.status, original.status);
      assert.equal(forwarded.body, original.body);
      const digest = createHash("sha256").update(original.body).digest("hex");
      // Pre-port Bun bytes for this fixed build ID. Review changes to the browser program.
      if (method === "GET") assert.equal(digest, "3f78a0468f15d70418be7d67027901aef7eff83ca8ab57545a95e2d705cba969");
      else assert.equal(original.body, "");
      for (const response of [local, dev]) {
        assert.equal(response.status, original.status);
        assert.equal(response.body, original.body);
        assert.equal(response.headers["x-mso-native-handler"], "service_worker");
        for (const name of ["content-type", "cache-control", "service-worker-allowed"]) {
          assert.equal(response.headers[name], original.headers[name], name);
        }
      }
      for (const name of ["x-content-type-options","permissions-policy","x-frame-options","cross-origin-opener-policy","referrer-policy"]) {
        if (forwarded.headers[name]) assert.equal(local.headers[name], forwarded.headers[name], name);
      }
      results.push({ method, target, status: original.status, digest });
    }
  }
  for (const [target, options] of [
    ["/api/sw", {method:"POST", headers:{"Sec-Fetch-Site":"same-origin"}}],
    ["/api/sw", {method:"POST", headers:{"Sec-Fetch-Site":"cross-site"}}],
    ["/sw.js", {method:"GET", headers:{"Content-Length":"1"}, body:"x"}],
    ["/api/sw", {method:"OPTIONS"}], ["/api/sw/extra", {}], ["/sw.js", {method:"POST"}],
  ]) {
    const [a,b] = await Promise.all([proxy,native].map(port => send(port,target,options)));
    assert.ok(a.status >= 400, target);
    assert.equal(comparable(a), comparable(b));
    assert.equal(b.headers["x-mso-native-handler"], undefined);
    results.push({ method: options.method ?? "GET", target, status: a.status });
  }
  for (const [method, headers, status] of [
    ["POST", {}, 403], ["POST", {"Sec-Fetch-Site":"same-origin"}, 405],
    ["POST", {"Sec-Fetch-Site":"cross-site"}, 403], ["OPTIONS", {}, 405],
  ]) {
    const [a,b] = await Promise.all([bun,server].map(port => send(port,"/api/sw",{method,headers})));
    assert.equal(a.status,status);
    assert.equal(b.status,status);
    assert.equal(b.headers.allow,a.headers.allow);
    assert.deepEqual(JSON.parse(b.body),JSON.parse(a.body));
    results.push({ method, target:"/api/sw", runtime:"development", status });
  }
  const metrics = [];
  if (process.platform === "linux") {
    // Short warm samples. Include Bun CPU in the forwarded case, never infer a
    // process can be removed from the deployment from these measurements.
    const snapshot = pid => {
      const stat = readFileSync("/proc/"+pid+"/stat","utf8").split(") ").at(-1).split(" ");
      const rss = readFileSync("/proc/"+pid+"/status","utf8").match(/VmRSS:\s+(\d+)/);
      return {ticks:Number(stat[11])+Number(stat[12]), rssKiB:Number(rss[1])};
    };
    for (const port of [proxy,native]) {
      const pid = hostPids.get(port);
      const before = snapshot(pid), upstream = snapshot(baseline.pid);
      const t = performance.now();
      for(let i=0;i<100;i++) assert.equal((await send(port,"/sw.js")).status,200);
      const elapsedMs = performance.now()-t;
      const after = snapshot(pid), end = snapshot(baseline.pid);
      metrics.push({path:port===proxy?"forwarded":"native", requests:100, elapsedMs,
        hostTicks:after.ticks-before.ticks, bunTicks:end.ticks-upstream.ticks,
        hostRssKiB:after.rssKiB, bunRssKiB:end.rssKiB});
    }
  }
  await stop(baseline);
  assert.ok((await send(proxy,"/sw.js")).status >= 500);
  for (const port of [native,server]) assert.equal((await send(port,"/sw.js")).status,200);
  console.log(JSON.stringify({ results, metrics, offline: true, rollbackUsesBun: true }, null, 2));
} finally {
  await Promise.all(children.map(stop));
  rmSync(scratch, { recursive: true, force: true });
}
