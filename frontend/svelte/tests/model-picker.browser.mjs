import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Synthetic browser check for the model picker. The fixture under
// tests/model-picker-fixture is a separate Vite root, never part of the app
// build, and its controller uses an injected catalog fetcher: no /api call,
// credential or provider request is made. Run from frontend/svelte:
//   node tests/model-picker.browser.mjs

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
    "--config", "tests/model-picker-fixture/vite.config.mjs",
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

  const text = (sel) => page.textContent(sel);
  const waitModels = (n) =>
    page.waitForFunction(
      (want) => document.querySelector('[data-testid="model-count"]')?.textContent === String(want),
      n,
      { timeout: 20_000 },
    );

  // 1. Keep private intent across refresh without offering unavailable models.
  await page.goto(`${base}/index.html?scenario=switch`);
  await waitModels(2);
  assert.equal(await text('[data-testid="selected"]'), "anthropic/claude-opus-4-8");
  await page.selectOption(".composer-model", "openai/gpt-4o");
  assert.equal(await text('[data-testid="selected"]'), "openai/gpt-4o");
  await page.click('[data-testid="refresh-b"]');
  await waitModels(1);
  assert.equal(await text('[data-testid="selected"]'), "openai/gpt-4o", "saved ref must survive the refresh");
  assert.equal(await page.$eval(".composer-model", (el) => el.value), "");
  assert.equal(await page.locator('.composer-model option[value="openai/gpt-4o"]').count(), 0);
  assert.equal(await page.locator(".composer-model option:checked").textContent(), "Choose a model");
  const switchOptions = await page.$$eval(".composer-model option", (els) => els.map((el) => el.value));
  assert.ok(switchOptions.includes("google/gemini-2.0-flash"), "fresh catalog option still listed");
  assert.notEqual(await page.$eval(".composer-model", (el) => el.value), "google/gemini-2.0-flash");
  passed.push("switch: stale model is hidden and no replacement is selected");

  // 2. A bare id that two providers expose is never redirected to one of them.
  await page.goto(`${base}/index.html?scenario=ambiguous`);
  await waitModels(2);
  assert.equal(await text('[data-testid="selected"]'), "gpt-4o");
  assert.equal(await page.$eval(".composer-model", (el) => el.value), "");
  assert.equal(await page.locator('.composer-model option[value="gpt-4o"]').count(), 0);
  assert.equal(await page.locator(".composer-model option:checked").textContent(), "Choose a model");
  await page.click('[data-testid="refresh-ambiguous"]');
  await waitModels(2);
  assert.equal(await text('[data-testid="selected"]'), "gpt-4o", "ambiguous bare id must stay unresolved");
  passed.push("ambiguous: bare gpt-4o stays gpt-4o with openai/gpt-4o and azure/gpt-4o both listed");

  // 3. Catalog failure surfaces the error, and Retry recovers with a selection.
  await page.goto(`${base}/index.html?scenario=error`);
  await page.waitForFunction(
    () => (document.querySelector('[data-testid="error"]')?.textContent ?? "").length > 0,
    null,
    { timeout: 20_000 },
  );
  assert.equal(await text('[data-testid="model-count"]'), "0");
  await page.click('[data-testid="retry"]');
  await waitModels(2);
  assert.equal(await text('[data-testid="error"]'), "");
  assert.equal(await text('[data-testid="selected"]'), "anthropic/claude-opus-4-8");
  passed.push("error: first catalog call fails with a visible error, Retry recovers and defaults to the first model");

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser checks: ${passed.length}/3`);
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5000)]);
}
