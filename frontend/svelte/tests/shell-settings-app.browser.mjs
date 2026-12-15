import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Real ShellSettingsApp, synthetic prefs API. Exercises the legacy preset
// migration into the select, a change, a reload, and a reset choice back to the
// default. No MSO service, session or real storage is involved.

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
    "--config", "tests/shell-settings-fixture/vite.config.mjs",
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
  const desktop = page.locator("#ss-desktop-shell");

  await page.goto(`${base}/index.html`);
  await desktop.waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(
    () => document.querySelector("#ss-desktop-shell")?.value === "windows",
    null,
    { timeout: 20_000 },
  );
  passed.push("migration: legacy windows preset becomes the selected desktop shell");

  await desktop.selectOption("dashboard");
  await page.waitForFunction(() => {
    const calls = globalThis.__msoCalls ?? [];
    return calls.some((call) => call.method === "POST" && call.url === "/api/prefs");
  }, null, { timeout: 10_000 });
  assert.equal(await desktop.inputValue(), "dashboard");
  passed.push("select: choosing Dashboard writes prefs and updates the control");

  await page.reload();
  await desktop.waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(
    () => document.querySelector("#ss-desktop-shell")?.value === "dashboard",
    null,
    { timeout: 20_000 },
  );
  passed.push("reload: the saved Dashboard choice survives a page reload");

  await desktop.selectOption("macos");
  await page.waitForFunction(() => {
    const calls = globalThis.__msoCalls ?? [];
    return calls.filter((call) => call.method === "POST").length >= 1;
  }, null, { timeout: 10_000 });
  await page.reload();
  await desktop.waitFor({ state: "visible", timeout: 20_000 });
  await page.waitForFunction(
    () => document.querySelector("#ss-desktop-shell")?.value === "macos",
    null,
    { timeout: 20_000 },
  );
  passed.push("reset: choosing macOS again survives a reload");

  const override = await page.locator("#ss-chrome").inputValue();
  await page.evaluate(() => localStorage.setItem("fixture.shell-settings.prefs",
    JSON.stringify({ tweaks: { shell: { desktop: "windows", override: "dashboard" } } })));
  await page.reload();
  await desktop.waitFor({ state: "visible" });
  assert.equal(await desktop.inputValue(), "macos");
  await page.getByRole("button", { name: "Refresh" }).click();
  await desktop.waitFor({ state: "visible" });
  assert.equal(await desktop.inputValue(), "macos");
  assert.equal(await page.locator("#ss-chrome").inputValue(), override);
  passed.push("opening and refreshing Shell Settings respects the local shell");

  // Mobile legacy preset: android from the old payload, switch to iOS, reload.
  const mobileContext = await browser.newContext();
  const mobilePage = await mobileContext.newPage();
  const mobileErrors = [];
  mobilePage.on("pageerror", (err) => mobileErrors.push(String(err)));
  await mobilePage.goto(`${base}/index.html?preset=android`);
  const mobile = mobilePage.locator("#ss-mobile-shell");
  await mobile.waitFor({ state: "visible", timeout: 20_000 });
  await mobilePage.waitForFunction(
    () => document.querySelector("#ss-mobile-shell")?.value === "android",
    null,
    { timeout: 20_000 },
  );
  await mobile.selectOption("ios");
  await mobilePage.waitForFunction(() => {
    const log = globalThis.__msoCalls ?? [];
    return log.some((call) => call.method === "POST");
  }, null, { timeout: 10_000 });
  await mobilePage.reload();
  await mobile.waitFor({ state: "visible", timeout: 20_000 });
  await mobilePage.waitForFunction(
    () => document.querySelector("#ss-mobile-shell")?.value === "ios",
    null,
    { timeout: 20_000 },
  );
  assert.deepEqual(mobileErrors, []);
  passed.push("mobile: legacy android preset selects Android, iOS save survives reload");
  await mobileContext.close();

  // Synthetic outage: first GET fails, Refresh recovers; first POST fails, a
  // second choice retries successfully, then a reload keeps the saved value.
  const failContext = await browser.newContext();
  const failPage = await failContext.newPage();
  const failErrors = [];
  failPage.on("pageerror", (err) => failErrors.push(String(err)));
  await failPage.goto(`${base}/index.html?preset=android&failGet=1&failPost=1`);
  await failPage.waitForFunction(
    () => (document.querySelector('[role="alert"]')?.textContent ?? "").includes("Preferences request failed (500)"),
    null,
    { timeout: 20_000 },
  );
  await failPage.getByRole("button", { name: "Refresh" }).click();
  const failMobile = failPage.locator("#ss-mobile-shell");
  await failMobile.waitFor({ state: "visible", timeout: 20_000 });
  await failPage.waitForFunction(
    () => document.querySelector("#ss-mobile-shell")?.value === "android",
    null,
    { timeout: 20_000 },
  );
  await failMobile.selectOption("ios");
  await failPage.waitForFunction(
    () => (document.querySelector('[role="alert"]')?.textContent ?? "").includes("Preferences update failed (500)"),
    null,
    { timeout: 10_000 },
  );
  await failMobile.selectOption("android");
  await failPage.waitForFunction(() => {
    const log = globalThis.__msoCalls ?? [];
    return log.filter((call) => call.method === "POST").length >= 2;
  }, null, { timeout: 10_000 });
  await failPage.goto(`${base}/index.html`);
  await failMobile.waitFor({ state: "visible", timeout: 20_000 });
  await failPage.waitForFunction(
    () => document.querySelector("#ss-mobile-shell")?.value === "android",
    null,
    { timeout: 20_000 },
  );
  assert.deepEqual(failErrors, []);
  passed.push("outage: GET failure recovers via Refresh, failed save retries, reload keeps the value");
  await failContext.close();

  const calls = await page.evaluate(() => globalThis.__msoCalls ?? []);
  assert.ok(calls.length > 0);
  assert.ok(calls.every((call) => call.url === "/api/prefs" && (call.method === "GET" || call.method === "POST")), JSON.stringify(calls));
  passed.push(`calls: ${calls.length} synthetic /api/prefs exchanges only`);

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser checks: ${passed.length}/8`);
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5000)]);
}
