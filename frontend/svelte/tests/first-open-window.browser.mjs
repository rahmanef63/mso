// First-open window behaviour: signing in must never open an app by itself.
//
// Reported symptom: an owner signing in on the VPS saw the Devices panel appear over the
// desktop before touching anything, which read as a broken feature popping up.
//
// The check is behavioural, not structural: after a real authenticated mount, count the
// windows the shell itself created. Explicit entry points must still work, and a deliberate
// /devices deep link must still land on the panel.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";
import { measureMenubar, runDesktopSweep, watchMonitorPosition, windowTitles } from "./_window-geometry.mjs";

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

const seed = (page) => page.addInitScript(() => {
  localStorage.setItem("mso:onboarding:v1", "done");
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" }));
});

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

  // 1) Desktop owner sign-in: no window at all until the operator opens one.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await seed(page);
    await watchMonitorPosition(page);
    await page.goto(base);
    await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
    await delay(600);
    const titles = await windowTitles(page);
    assert.deepEqual(titles, [], `sign-in must not open an app, got ${JSON.stringify(titles)}`);
    assert.equal(await page.locator("[data-devices-state]").count(), 0, "Devices content mounted without being opened");
    const position = await page.locator(".os-desktop-stage .monitor-widget").evaluate((card) => {
      const { x, y } = card.getBoundingClientRect();
      return { initial: window.initialMonitorPosition, ready: { x, y } };
    });
    assert.deepEqual(position.initial, position.ready, "session lookup and menu loading must preserve monitor position");
    console.log("PASS first-open desktop: stable monitor position and zero windows after owner sign-in");

    // The desktop widget stack is absolutely positioned on the wallpaper layer, so the icon
    // grid has to stop before it. Measured as real intersections, not as a CSS claim.
    const overlap = await page.evaluate(() => {
      const rects = (sel) => [...document.querySelectorAll(sel)].map((el) => {
        const b = el.getBoundingClientRect();
        return { left: b.left, top: b.top, right: b.right, bottom: b.bottom };
      });
      const icons = rects(".desktop-icon-cell");
      const cards = rects(".desktop-widget-layer .widget-card");
      const hits = [];
      for (const i of icons) for (const c of cards) {
        const w = Math.min(i.right, c.right) - Math.max(i.left, c.left);
        const h = Math.min(i.bottom, c.bottom) - Math.max(i.top, c.top);
        if (w > 0.5 && h > 0.5) hits.push(Math.round(w * h));
      }
      return { icons: icons.length, cards: cards.length, hits };
    });
    assert.ok(overlap.icons > 0 && overlap.cards > 0, `widget stack and icons must both render, got ${JSON.stringify(overlap)}`);
    assert.deepEqual(overlap.hits, [], `desktop icons must not sit under widget cards, got areas ${overlap.hits.join(",")}`);
    console.log(`PASS desktop widgets clear the icon grid (${overlap.icons} icons, ${overlap.cards} cards)`);

    // 2) Explicit entry still opens exactly one shell, and it closes.
    await page.locator('button[aria-label="Open Devices"]').first().dblclick();
    await page.locator("[data-devices-state='ready']").waitFor({ state: "visible", timeout: 10_000 });
    const opened = await windowTitles(page);
    assert.deepEqual(opened, ["Devices title bar"], `explicit open should create one window, got ${JSON.stringify(opened)}`);
    assert.equal(await page.locator("[data-devices-state]").count(), 1, "Devices must render one panel, not a nested copy");
    // The device name and session marker occupy separate lines but form
    // one accessible button label for keyboard and screen reader users.
    const self = page.getByRole("button", { name: /^Owner fixture This device owner$/i });
    await self.waitFor({ timeout: 5_000 });
    assert.match(await self.innerText(), /^Owner fixture\s+This device\s+owner$/i);
    await page.getByRole("button", { name: "Close Devices" }).click();
    await page.locator("[data-devices-state]").waitFor({ state: "detached", timeout: 10_000 });
    assert.deepEqual(await windowTitles(page), [], "closing Devices must leave no window behind");
    console.log("PASS explicit Devices: one window, closes cleanly");

    // 3) Reopen keeps working (no one-shot guard left over from the old auto-open).
    await page.locator('button[aria-label="Open Devices"]').first().dblclick();
    await page.locator("[data-devices-state='ready']").waitFor({ state: "visible", timeout: 10_000 });
    assert.deepEqual(await windowTitles(page), ["Devices title bar"], "reopen must work after a close");
    console.log("PASS Devices reopen after close");
    await page.close();
  }

  // 4) Deliberate deep link still restores the panel.
  {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await seed(page);
    await page.goto(`${base}/devices`);
    await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
    await page.locator("[data-devices-state='ready']").waitFor({ state: "visible", timeout: 10_000 });
    assert.deepEqual(await windowTitles(page), ["Devices title bar"], "deep link must still open Devices");
    console.log("PASS /devices deep link opens the panel");
    await page.close();
  }

  // 5) Phone sign-in stays clear too, and the iOS app bar is the only place the app is named.
  {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await seed(page);
    await page.goto(base);
    await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
    await delay(600);
    assert.deepEqual(await windowTitles(page), [], "phone sign-in must not open an app");
    assert.equal(await page.locator("[data-devices-state]").count(), 0, "Devices mounted on phone sign-in");
    console.log("PASS first-open phone 390: zero windows after owner sign-in");

    await page.goto(`${base}/settings`);
    await page.locator("[data-settings-state='ready']").waitFor({ state: "visible", timeout: 15_000 });
    const titles = await page.evaluate(() =>
      [...document.querySelectorAll("h1")].map((el) => el.textContent?.trim()).filter((t) => t === "Settings"));
    assert.equal(titles.length, 1, `settings must be named once on a phone, got ${titles.length}`);
    const inBar = await page.locator(".mobile-app-bar h1", { hasText: "Settings" }).count();
    assert.equal(inBar, 1, "the app bar must own the phone title");
    console.log("PASS phone settings: one title, owned by the app bar");
    await page.close();
  }

  // 6) Breakpoint sweep for both desktop shells: the widget stack must clear the icon
  //    grid and the monitor card. The Windows monitor used to obscure the first row at 1280.
  const sweepWidths = [[768, 1024], [1024, 768], [1280, 800], [1366, 768], [1440, 900]];
  await runDesktopSweep({ browser, base, chrome: "macos", widths: sweepWidths });
  await runDesktopSweep({ browser, base, chrome: "windows", widths: sweepWidths });

  // 7) macOS menu bar: trailing menus and the telemetry readout drop out instead of painting
  //    over the status cluster. 768 still cannot fit the readout; wider bars keep it when it
  //    clears the status cluster. 1440 keeps every menu.
  for (const [width, height] of [[768, 1024], [1024, 768], [1440, 900]]) {
    const page = await browser.newPage({ viewport: { width, height } });
    await seed(page);
    await page.goto(base);
    await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
    await page.locator(".macos-menubar").waitFor({ state: "visible", timeout: 15_000 });
    await delay(700);
    const m = await measureMenubar(page);
    assert.ok(m, `${width} menubar missing`);
    assert.deepEqual(m.collisions, [], `${width} menu items overlap the status cluster: ${m.collisions.join(",")}`);
    assert.equal(m.overflowX, false, `${width} menubar overflows horizontally`);
    assert.ok(m.menus.length >= 4, `${width} kept only ${m.menus.length} menus: ${m.menus.join(",")}`);
    if (width >= 1440) {
      assert.equal(m.menus.length, 7, `wide bar must keep every menu, got ${m.menus.join(",")}`);
      assert.equal(m.telemetryVisible, true, "wide bar must keep the telemetry readout");
    } else if (width <= 768) {
      assert.equal(m.telemetryVisible, false, `${width} should drop telemetry before menus`);
    }
    console.log(`PASS menubar ${width}: ${m.menus.length} menus, ${m.clusterItems} status items, no overlap`);
    if (width === 1440) {
      // Exercise the same bar across the 52rem breakpoint, including re-expansion.
      const telemetry = page.locator('.macos-menubar [data-status="telemetry"]');
      for (const nextWidth of [832, 768, 1440]) {
        await page.setViewportSize({ width: nextWidth, height });
        await telemetry.waitFor({ state: nextWidth === 1440 ? "visible" : "hidden" });
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        const resized = await measureMenubar(page);
        assert.ok(resized, `${nextWidth} menubar missing after resize`);
        assert.equal(resized.telemetryVisible, nextWidth === 1440, `${nextWidth} telemetry after resize`);
        assert.deepEqual(resized.collisions, [], `${nextWidth} status collision after resize`);
        assert.equal(resized.overflowX, false, `${nextWidth} overflow after resize`);
        if (nextWidth === 1440) assert.equal(resized.menus.length, 7);
      }
      console.log("PASS menubar resize 1440 → 832 → 768 → 1440");
    }
    await page.close();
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
