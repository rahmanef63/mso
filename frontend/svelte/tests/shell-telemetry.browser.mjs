import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Early-shell regression for a telemetry outage.
//
// Before 346000dd a failing /api/v1/sys/stats made createMonitor report a bare error,
// Monitor never announced the (valid) session, and the whole cockpit stayed on the
// sign-in surface: no dock, no icons, no widgets. This pins the fixed contract:
//   - valid session + stats 503  -> cockpit unlocks, monitor card explains the outage
//   - stats recover + Refresh    -> metrics render again
//   - auth 401                   -> sign-in surface, never the cockpit
// Synthetic backend, synthetic storage; no production traffic.

const ownerSession = { authenticated: true, deviceId: "fixture-owner", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1 << 30, total: 4 << 30 }, disk: { used: 1, total: 2 }, uptime: 3600 };

async function freePort() {
  const probe = createNetServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

let statsDown = true;
let releaseStats;
const statsGate = new Promise((resolve) => { releaseStats = resolve; });
let samples = 0;
let authMode = "owner";
const backend = createServer(async (req, res) => {
  const path = new URL(req.url ?? "/", "http://x").pathname;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (path === "/api/auth/me") {
    if (authMode === "owner") return res.end(JSON.stringify(ownerSession));
    res.statusCode = 401;
    return res.end(JSON.stringify({ error: "unauthorized" }));
  }
  if (path === "/api/v1/sys/stats") {
    samples++;
    await statsGate;
    if (statsDown) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: "unavailable" }));
    }
    return res.end(JSON.stringify(stats));
  }
  res.end("{}");
});

let browser;
let preview;
try {
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const port = await freePort();
  preview = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"],
    { cwd: process.cwd(), env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: ["ignore", "pipe", "pipe"] },
  );
  const base = `http://127.0.0.1:${port}`;
  let listening = false;
  for (let i = 0; i < 200; i += 1) {
    if (preview.exitCode !== null) throw new Error("preview exited early");
    try { listening = (await fetch(base)).ok; } catch { /* starting */ }
    if (listening) break;
    await delay(100);
  }
  if (!listening) throw new Error("preview did not start");
  browser = await launchChromium();

  // 1. Valid session, telemetry down: the cockpit must be unlocked.
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" })));
  await page.goto(base);
  for (let i = 0; i < 100; i += 1) {
    if (await page.evaluate(() => Boolean(document.querySelector(".dock-shell")))) break;
    await delay(200);
  }
  assert.equal(await page.locator(".dock-shell").count(), 1, "the dock must open before metrics arrive");
  assert.equal(await page.locator('[data-monitor-state="loading"]').count(), 1);
  assert.equal(samples, 1, "desktop consumers must share the initial request");
  releaseStats();
  await page.locator('[data-monitor-state="error"]').waitFor();
  const degraded = await page.evaluate(() => ({
    dock: Boolean(document.querySelector(".dock-shell")),
    widgets: Boolean(document.querySelector(".desktop-widgets")),
    login: Boolean(document.querySelector("form.auth-form, .lock-stage, input[type=password]")),
    note: (document.querySelector(".monitor-note")?.textContent ?? "").trim(),
  }));
  assert.equal(degraded.dock, true, "dock missing while only telemetry is down");
  assert.equal(degraded.widgets, true, "widget stack missing while only telemetry is down");
  assert.equal(degraded.login, false, "a telemetry outage must not show the sign-in form");
  assert.match(degraded.note, /503|unavailable/i, `monitor note did not explain the outage: ${degraded.note}`);

  // 2. Recovery: stats come back, one Refresh restores the numbers.
  statsDown = false;
  await page.getByRole("button", { name: "Refresh" }).first().click();
  for (let i = 0; i < 50; i += 1) {
    if (await page.evaluate(() => document.querySelector(".kpi-value") !== null)) break;
    await delay(200);
  }
  const cpu = (await page.locator(".kpi-value").first().innerText()).trim();
  assert.equal(cpu, "12.0%", `recovered CPU readback was ${cpu}`);

  // 3. A second Refresh while healthy stays healthy (no stale/aborted response flips it).
  await page.getByRole("button", { name: "Refresh" }).first().click();
  await page.getByRole("button", { name: "Refresh" }).first().click();
  await delay(1200);
  assert.equal((await page.locator(".kpi-value").first().innerText()).trim(), "12.0%");
  // 4. Losing the session while a private window is open retires that window.
  await page.evaluate(() => {
    history.pushState({}, "", "/clipboard");
    dispatchEvent(new PopStateEvent("popstate"));
  });
  const input = page.locator("#clipboard-snippet-input");
  await input.fill("Private fixture draft");
  authMode = "denied";
  await page.locator(".monitor-widget .refresh-btn").first().evaluate((button) => button.click());
  await page.locator('[data-monitor-state="signed-out"]').waitFor();
  assert.equal(await input.count(), 0);
  assert.equal(await page.locator(".dock-shell").count(), 0);
  await page.close();

  console.log("PASS shell telemetry: degraded unlocks cockpit and recovery restores metrics");
} finally {
  releaseStats();
  await browser?.close();
  if (preview && preview.exitCode === null) {
    preview.kill("SIGTERM");
    await once(preview, "exit");
  }
  backend.closeAllConnections();
  backend.close();
}
