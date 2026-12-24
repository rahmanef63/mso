import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Component integration, not the shell: the real FilesManager and the real
// MediaViewerApp are mounted in a fixture; the handoff callback stands in for
// WorkspaceRoot's openApp. All host calls are synthetic.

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
    "--config", "tests/files-viewer-fixture/vite.config.mjs",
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

  await page.goto(`${base}/index.html`);
  const csvRow = page.locator('[data-entry-open="table.csv"]');
  await csvRow.waitFor({ state: "visible", timeout: 20_000 });
  await csvRow.dblclick();

  const openButton = page.getByRole("button", { name: "Open in Media Viewer" });
  await openButton.waitFor({ state: "visible", timeout: 10_000 });
  await openButton.click();

  const viewer = page.locator('[data-testid="viewer-frame"]');
  await viewer.locator(".mv-table").waitFor({ state: "visible", timeout: 20_000 });
  assert.equal(await viewer.locator(".mv-table tr").count(), 2);
  assert.equal((await viewer.locator(".mv-table td").first().textContent())?.trim(), "name");
  passed.push("files -> viewer: CSV preview button opens the real viewer table");

  const mdRow = page.locator('[data-entry-open="notes.md"]');
  await mdRow.dblclick();
  await openButton.waitFor({ state: "visible", timeout: 10_000 });
  await openButton.click();
  await viewer.locator(".mv-markdown").waitFor({ state: "visible", timeout: 20_000 });
  assert.match((await viewer.locator(".mv-md-heading").first().textContent()) ?? "", /Notes/);
  assert.equal(await page.locator('[data-testid="viewer-frame"]').count(), 1, "the handoff reuses one viewer window");
  passed.push("files -> viewer: Markdown preview button opens the rendered subset");

  const calls = await page.evaluate(() => globalThis.__msoCalls ?? []);
  const allowed = ["/api/v1/fs/list", "/api/v1/fs/usage", "/api/v1/fs/read", "/api/v1/fs/raw"];
  assert.ok(calls.length > 0);
  assert.ok(calls.every((call) => call.method === "GET" && allowed.some((prefix) => call.url.startsWith(prefix))), JSON.stringify(calls));
  passed.push(`calls: ${calls.length} synthetic GETs only, no mutation`);

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser checks: ${passed.length}/3`);
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5000)]);
}
