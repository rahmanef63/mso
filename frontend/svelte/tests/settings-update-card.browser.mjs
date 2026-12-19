import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Renders the real SoftwareUpdateCard against synthetic host statuses. The
// fixture answers every fetch locally, so no updater endpoint is contacted.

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
    "--config", "tests/settings-update-fixture/vite.config.mjs",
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

  const state = (sel = "section[data-software-update-state]") =>
    page.getAttribute(sel, "data-software-update-state");
  const text = (sel) => page.textContent(sel);
  const calls = async () => JSON.parse(await text('[data-testid="calls"]'));

  async function load(scenario) {
    await page.goto(`${base}/index.html?scenario=${scenario}`);
    await page.waitForFunction(
      () => document.querySelector("section[data-software-update-state]")?.getAttribute("data-software-update-state") !== "loading",
      null,
      { timeout: 20_000 },
    );
  }

  // 1. Stale behind count after a failed remote check must not advertise an update.
  await load("stale");
  assert.equal(await state(), "up-to-date", "stale behind must not tag an available update");
  assert.equal((await text(".update-pill")).trim(), "Update status unknown");
  assert.equal(await page.getByRole("button", { name: "Update version" }).count(), 0);
  assert.equal(await page.getByText("Install the available update").count(), 0);
  passed.push("stale: behind 3 without remote check renders unknown, no update action");

  // 2. Verified newer version still advertises and offers the action.
  await load("verified");
  assert.equal(await state(), "update-available");
  assert.equal((await text(".update-pill")).trim(), "Update available");
  assert.equal(await page.getByRole("button", { name: "Update version" }).count(), 1);
  passed.push("verified: behind 3 with remote check renders available plus Update version");

  // 3. A pending local build stays available even without a remote check.
  await load("pending");
  assert.equal(await state(), "update-available");
  assert.equal((await text(".update-pill")).trim(), "Rebuild pending");
  assert.equal(await page.getByRole("button", { name: "Rebuild and restart" }).count(), 1);
  passed.push("pending: local build mismatch renders Rebuild pending");

  // 3b. A pending local build still counts without a remote check (v1 rule).
  await load("pendingStale");
  assert.equal(await state(), "update-available");
  assert.equal((await text(".update-pill")).trim(), "Rebuild pending");
  passed.push("pendingStale: pending build alone still tags rebuild pending");

  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    await load("staleRust");
    assert.equal(await state(), "update-available");
    assert.equal((await text(".update-pill")).trim(), "Rust shell unverified");
    assert.doesNotMatch(await text(".update-metrics"), /differs from checkout|Up to date/);
    assert.ok(await page.getByText(/mso update status/).isVisible());
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    assert.equal((await calls()).filter((call) => call.method === "POST").length, 0);
    passed.push(`staleRust: matching Bun with unverified Rust visible at ${width}px`);
  }

  // 4. Fresh checkout stays up to date.
  await load("fresh");
  assert.equal(await state(), "up-to-date");
  assert.equal((await text(".update-pill")).trim(), "Up to date");
  passed.push("fresh: clean verified checkout stays up to date");

  // 4a. No build SHA: the served version cannot be confirmed against the
  // checkout, so the card must not claim it matches. Controls stay usable.
  await load("noBuild");
  assert.equal(await state(), "running-unverified");
  assert.equal((await text(".update-pill")).trim(), "Running version not verified");
  assert.match((await text(".update-metrics")) ?? "", /reports no commit SHA/);
  assert.equal(await page.getByText("Up to date").count(), 0);
  assert.equal(await page.getByRole("button", { name: "Rebuild and restart" }).count(), 1);
  passed.push("noBuild: missing build SHA renders informational unverified, no up-to-date claim");

  // 4b. A build naming a different commit keeps the higher priority pending state.
  await load("pendingDiff");
  assert.equal(await state(), "update-available");
  assert.equal((await text(".update-pill")).trim(), "Rebuild pending");
  assert.match((await text(".update-metrics")) ?? "", /99999999/);
  passed.push("pendingDiff: different build commit keeps Rebuild pending over unverified");

  // 4c. Owner-only surface: a non-owner gets the notice, never the actions.
  await page.goto(`${base}/index.html?scenario=verified&role=viewer`);
  await page.waitForFunction(
    () => document.querySelector('[data-testid="card"]')?.textContent?.includes("Owner role is required"),
    null,
    { timeout: 20_000 },
  );
  assert.equal(await state(), "owner-only");
  assert.match((await text('[data-testid="card"]')) ?? "", /Sign in from an Owner device/);
  for (const name of ["Update version", "Rebuild and restart", "Check for updates", "Refresh"])
    assert.equal(await page.getByRole("button", { name }).count(), 0, `${name} must not render for a viewer`);
  passed.push("viewer: owner-only notice renders with zero update actions");

  // 4d. Host read failure: the error is visible and no update action is offered.
  await load("error");
  assert.equal(await state(), "error");
  assert.match(await text('[role="alert"]'), /Software update request failed \(500\)/);
  for (const name of ["Update version", "Rebuild and restart", "Check for updates"])
    assert.equal(await page.getByRole("button", { name }).count(), 0, `${name} must not render on read error`);
  assert.equal(await page.getByText("Install the available update").count(), 0);
  passed.push("error: host read failure renders the alert and no update action");

  // 5. No real updater calls: only synthetic GETs to the status endpoint.
  await delay(300);
  const seen = await calls();
  assert.ok(seen.length >= 1, "the card must have read status at least once");
  assert.ok(seen.every((c) => c.method === "GET" && c.url === "/api/v1/sys/update"), JSON.stringify(seen));
  passed.push(`calls: ${seen.length} synthetic GET(s), zero POST/updater action`);

  assert.deepEqual(pageErrors, [], `page errors: ${pageErrors.join("; ")}`);
  for (const line of passed) console.log(`PASS ${line}`);
  console.log(`PASS browser checks: ${passed.length}`);
} finally {
  await browser?.close().catch(() => {});
  server.kill("SIGTERM");
  await Promise.race([once(server, "exit"), delay(5000)]);
}
