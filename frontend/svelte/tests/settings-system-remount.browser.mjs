import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Renders the real Settings SystemSection, changes the update channel, remounts
// it, and checks the select still shows the saved value. The host is synthetic:
// only cleanup, federation and update-automation endpoints exist, all in-memory.

async function freePort() {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((r) => probe.close(r));
  return port;
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const server = spawn(
  process.execPath,
  [
    "node_modules/vite/bin/vite.js",
    "--config", "tests/settings-system-fixture/vite.config.mjs",
    "--host", "127.0.0.1",
    "--port", String(port),
    "--strictPort",
    "--logLevel", "warn",
  ],
  { cwd: process.cwd(), stdio: ["ignore", "pipe", "pipe"] },
);
let serverLog = "";
server.stdout.on("data", (b) => { serverLog += b; });
server.stderr.on("data", (b) => { serverLog += b; });

async function waitForServer() {
  for (let i = 0; i < 120; i++) {
    try {
      const res = await fetch(base, { redirect: "manual" });
      if (res.status < 500) return;
    } catch { /* not up yet */ }
    await delay(500);
  }
  throw new Error(`fixture server did not start. log:\n${serverLog.slice(-2000)}`);
}

let browser;
const passed = [];
try {
  await waitForServer();
  browser = await launchChromium();
  const page = await browser.newPage();
  const pageErrors = [];
  page.on("pageerror", (err) => pageErrors.push(String(err)));

  const select = page.locator("#sys-update-channel");
  const calls = () => page.evaluate(() => globalThis.__msoCalls ?? []);

  await page.goto(`${base}/index.html`);
  await select.waitFor({ state: "visible", timeout: 20_000 });
  assert.equal(await select.inputValue(), "stable");
  passed.push("render: real SystemSection shows the stored channel (stable)");

  // Saving goes through the real control, not a direct store call.
  await select.selectOption("main");
  await page.waitForFunction(() => {
    const list = globalThis.__msoCalls ?? [];
    return list.some((c) => c.method === "POST");
  }, null, { timeout: 10_000 });
  await delay(200);
  assert.equal(await select.inputValue(), "main");
  passed.push("save: selecting Rolling main POSTs and the control shows main");

  // Remount the section: the select must be rebuilt from the host read, not memory.
  await page.click('[data-testid="remount"]');
  await select.waitFor({ state: "visible", timeout: 20_000 });
  await delay(300);
  assert.equal(await select.inputValue(), "main", "after remount the saved channel must persist");
  passed.push("remount: channel selection survives a full SystemSection remount");

  const seen = await calls();
  const automationGets = seen.filter((c) => c.method === "GET" && c.url === "/api/v1/sys/update/automation").length;
  const automationPosts = seen.filter((c) => c.method === "POST" && c.url === "/api/v1/sys/update/automation").length;
  assert.ok(automationGets >= 2, `expected initial + remount reads, got ${automationGets}`);
  assert.equal(automationPosts, 1, "exactly one automation save");
  assert.ok(seen.some((c) => c.url === "/api/v1/sys/cleanup"), "system section rendered its cleanup panel");
  assert.ok(seen.some((c) => c.url === "/api/v1/federation/status"), "system section rendered its federation panel");
  const allowed = new Set(["/api/v1/sys/cleanup", "/api/v1/federation/status", "/api/v1/sys/update/automation"]);
  assert.ok(seen.every((c) => allowed.has(c.url)), JSON.stringify(seen));
  passed.push(`calls: ${automationGets} automation reads, 1 save, cleanup+federation rendered, nothing else`);

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser checks: ${passed.length}/4`);
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5000)]);
}
