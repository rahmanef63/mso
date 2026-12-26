// Phone shells must survive rotation, a short landscape screen and narrow overlays.
//
// Reported symptoms: rotating a phone swapped it to the macOS desktop, a pinned iOS shell in
// landscape showed two empty iPad panes, and the command palette pushed Close off the edge.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";
import { checkPhoneHome } from "./_ios-home-checks.mjs";
import { checkAndroidSession, checkPhoneControlCenter } from "./_phone-access-checks.mjs";
import { checkPhoneWindow } from "./_phone-window-checks.mjs";

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };
const devices = {
  pending: {},
  approved: { "fixture-owner-0001": { label: "Owner fixture", ip: "127.0.0.1", role: "owner", approvedAt: 1_700_000_000_000 } },
};

async function freeLoopbackPort() {
  const probe = createNetServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

const backend = createServer((req, res) => {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (url.pathname === "/api/auth/me") res.end(JSON.stringify(ownerSession));
  else if (url.pathname === "/api/auth/devices") res.end(JSON.stringify(devices));
  else if (url.pathname === "/api/v1/sys/stats") res.end(JSON.stringify(stats));
  else if (url.pathname === "/api/prefs") res.end(JSON.stringify({ tweaks: {}, quicklinks: [], updatedAt: Date.now() }));
  else if (url.pathname === "/api/mcp/tokens") res.end(JSON.stringify({ enabled: false, tokens: [] }));
  else if (url.pathname === "/api/mcp/activity") res.end(JSON.stringify({ entries: [] }));
  else { res.statusCode = 404; res.end("{}"); }
});

const seed = (page, prefs) => page.addInitScript((value) => {
  localStorage.setItem("mso:onboarding:v1", "done");
  if (value) localStorage.setItem("sv:shell", JSON.stringify(value));
}, prefs);
const phone = (width, height, userAgent) => ({
  viewport: { width, height }, screen: { width, height }, hasTouch: true, isMobile: true, userAgent,
});
const chromeOf = (page, id) => page.locator(`.workspace[data-chrome="${id}"]`).waitFor({ timeout: 15_000 });

let browser;
let preview;
let output = "";
try {
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const previewPort = await freeLoopbackPort();
  preview = spawn(
    process.execPath,
    ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(previewPort), "--strictPort"],
    { cwd: process.cwd(), env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: ["ignore", "pipe", "pipe"] },
  );
  preview.stdout.on("data", (c) => { output += c; });
  preview.stderr.on("data", (c) => { output += c; });
  const base = `http://127.0.0.1:${previewPort}`;
  let listening = false;
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    if (preview.exitCode !== null) throw new Error(`preview exited: ${output}`);
    try { listening = (await fetch(base)).ok; } catch { /* starting */ }
    if (listening) break;
    await delay(100);
  }
  assert.ok(listening, output);
  browser = await launchChromium();

  const agents = [["ios", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"], ["android", "Mozilla/5.0 (Linux; Android 15; Pixel 8)"]];
  for (const [shell, userAgent] of agents) {
    const page = await browser.newPage(phone(390, 844, userAgent));
    await seed(page);
    await page.goto(`${base}/devices`);
    await chromeOf(page, shell);
    await page.locator('[data-win-app="devices"]').waitFor();
    await page.setViewportSize({ width: 844, height: 390 });
    await delay(300);
    assert.equal(await page.locator(".workspace").getAttribute("data-chrome"), shell, `${shell} must survive rotation`);
    const box = await page.locator('[data-win-app="devices"]').boundingBox();
    assert.ok(box && box.y < 390 && box.width > 800, `${shell} window left the landscape screen: ${JSON.stringify(box)}`);
    await page.close();
    console.log(`PASS ${shell} keeps its shell and window after rotation`);
  }

  for (const [shell, userAgent] of agents) {
    const page = await browser.newPage({ ...phone(320, 568, userAgent), reducedMotion: "reduce" });
    await seed(page, shell === "ios" ? { desktop: "macos", mobile: shell, override: shell, iosStyle: "modern" } : null);
    await page.goto(`${base}/clipboard`);
    await chromeOf(page, shell);
    await checkPhoneWindow(page, shell);
    await page.close();
    console.log(`PASS ${shell} keeps the Clipboard draft and respects landscape cutouts`);
  }

  {
    const page = await browser.newPage({ ...phone(390, 844, agents[1][1]), reducedMotion: "reduce" });
    await seed(page, { desktop: "macos", mobile: "android", override: "android" });
    await checkAndroidSession(page, base);
    await page.close();
    console.log("PASS Android resets transient controls only when access changes");
  }

  {
    const page = await browser.newPage({ ...phone(320, 568, agents[0][1]), reducedMotion: "reduce" });
    await seed(page, { desktop: "macos", mobile: "ios", override: "ios" });
    await checkPhoneControlCenter(page, base);
    await page.close();
    console.log("PASS iOS Control Center keeps focus visible through rotation and returns it on Escape");
  }

  // Same viewport driven by a tablet-sized screen still gets the desktop shell.
  {
    const page = await browser.newPage({ ...phone(820, 1180), screen: { width: 820, height: 1180 } });
    await seed(page);
    await page.goto(base);
    await chromeOf(page, "macos");
    await page.close();
    console.log("PASS tablet keeps the desktop shell in Auto");
  }

  {
    const page = await browser.newPage(phone(844, 390));
    await seed(page, { desktop: "macos", mobile: "ios", override: "ios" });
    await page.goto(base);
    await chromeOf(page, "ios");
    const apps = page.getByRole("region", { name: "Home screen apps" });
    await apps.waitFor();
    assert.equal(await page.locator(".ios-pad-split").count(), 0, "a phone must not get the iPad split");
    assert.equal(await page.locator(".ios-shell").getAttribute("data-device-form"), "iphone-fluid");
    const widget = await page.locator(".ios-widget-surface").boundingBox();
    assert.ok(widget.height > 60, `monitor widget was crushed to ${widget.height}px`);
    const library = page.getByRole("button", { name: /^App Library, / });
    await library.scrollIntoViewIfNeeded();
    await library.click();
    await page.locator("#ios-app-library").waitFor();
    await page.close();
    console.log("PASS iOS landscape home shows apps and scrolls to the last one");
  }

  for (const width of [320, 390]) {
    const page = await browser.newPage({ ...phone(width, 844), reducedMotion: "reduce" });
    await seed(page, { desktop: "macos", mobile: "ios", override: "ios" });
    await page.goto(base);
    await chromeOf(page, "ios");
    await checkPhoneHome(page);
    await page.close();
    console.log(`PASS iOS ${width}: pins, role library, focus, reversible Search and account`);
  }

  for (const [shell, width] of [["ios", 320], ["ios", 390], ["android", 320], ["android", 390]]) {
    const page = await browser.newPage(phone(width, 700));
    await seed(page, { desktop: "macos", mobile: shell, override: shell });
    await page.goto(base);
    await chromeOf(page, shell);
    await page.keyboard.press("Control+k");
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    const field = dialog.getByRole("combobox");
    await field.fill("X".repeat(128));
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), "empty state overflow");
    const reset = dialog.getByRole("button", { name: "Reset search" });
    await reset.tap();
    assert.equal(await field.inputValue(), "");
    assert.ok(await field.evaluate((el) => el === document.activeElement));
    await field.fill("open");
    const minTarget = shell === "android" ? 48 : 44;
    for (const target of [field, dialog.getByRole("button", { name: "Clear" }), dialog.getByRole("option").first()]) {
      const bounds = await target.boundingBox();
      assert.ok(bounds.width >= minTarget && bounds.height >= minTarget, `${shell}: touch target`);
    }
    const fits = await dialog.evaluate((el) => {
      const edge = el.getBoundingClientRect().right;
      return [...el.querySelectorAll("button")].every((b) => b.getBoundingClientRect().right <= edge);
    });
    assert.ok(fits, `${shell} ${width}: palette controls pass the dialog edge`);
    await page.evaluate(() => { document.documentElement.style.fontSize = "200%"; });
    assert.ok((await field.boundingBox()).width >= 110, "search remains readable at 200% text");
    assert.ok(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth), "large text overflow");
    await dialog.getByRole("button", { name: "Close", exact: true }).click();
    await dialog.waitFor({ state: "hidden" });
    await page.close();
    console.log(`PASS palette ${shell} ${width}: controls fit and Close works`);
  }
} finally {
  await browser?.close();
  if (preview && preview.exitCode === null) {
    preview.kill("SIGTERM");
    await once(preview, "exit");
  }
  backend.closeAllConnections();
  backend.close();
}
