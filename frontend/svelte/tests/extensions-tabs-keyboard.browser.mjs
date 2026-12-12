import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as net } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Roving tabindex with MANUAL activation: arrows move focus only, Enter/Space activate,
// leaving the list returns the roving index to the selected tab. Synthetic backend with
// a panel-request counter proves no fetch happens on focus movement.

const owner = { authenticated: true, deviceId: "fx", deviceLabel: "Fixture", role: "owner" };
let panelRequests = 0;
const PASS_THROUGH = ["/api/auth/me", "/api/v1/sys/stats"];
const backend = createServer((req, res) => {
  const u = new URL(req.url ?? "/", "http://x");
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store");
  if (u.pathname === "/api/auth/me") return res.end(JSON.stringify(owner));
  if (u.pathname === "/api/v1/sys/stats") return res.end(JSON.stringify({ cpu: { pct: 1, cores: 2 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 }));
  if (u.pathname.startsWith("/api/")) panelRequests += 1;
  res.end("{}");
});

let browser; let preview;
try {
  backend.listen(0, "127.0.0.1"); await once(backend, "listening");
  const probe = net(); probe.listen(0, "127.0.0.1"); await once(probe, "listening"); const port = probe.address().port; await new Promise((r) => probe.close(r));
  preview = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: process.cwd(), env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: ["ignore", "pipe", "pipe"] });
  const base = `http://127.0.0.1:${port}`;
  let up = false; for (let i = 0; i < 200; i += 1) { try { up = (await fetch(base)).ok; } catch {} if (up) break; await delay(100); }
  assert.ok(up, "preview did not start");
  browser = await launchChromium();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
  await page.addInitScript(() => localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" })));
  await page.goto(base);
  for (let i = 0; i < 100; i += 1) { if (await page.evaluate(() => Boolean(document.querySelector(".dock-shell")))) break; await delay(200); }
  // Open Extensions the way the shell under test exposes it. The desktop icon is the
  // macOS path (this fixture pins desktop: macos, and macOS has no "Workspace apps" dock
  // nav); the dock button and the generic button name remain for the other shells.
  const desktopIcon = page.locator('[data-app="extensions"]').first();
  const dockBtn = page.locator('nav[aria-label="Workspace apps"] button[aria-label="Extensions"]');
  if (await desktopIcon.count()) await desktopIcon.dblclick();
  else if (await dockBtn.count()) await dockBtn.first().click();
  else await page.getByRole("button", { name: /Open Extensions|Extensions/ }).first().click();
  const tabs = page.locator('[role="tab"]');
  await tabs.first().waitFor({ timeout: 10000 });
  const ids = await tabs.evaluateAll((els) => els.map((e) => e.id));
  assert.ok(ids.length >= 2, `needs at least two tabs, got ${ids.length}`);
  const selected = () => page.evaluate(() => document.querySelector('[role="tab"][aria-selected="true"]')?.id ?? null);
  const active = () => page.evaluate(() => document.activeElement?.id ?? null);

  await tabs.first().focus();
  const startSelected = await selected();
  const startCount = panelRequests;

  await page.keyboard.press("ArrowRight");
  assert.equal(await active(), ids[1], "ArrowRight did not move focus");
  assert.equal(await selected(), startSelected, "ArrowRight activated a tab");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await active(), ids[0], "ArrowLeft did not move focus back");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await active(), ids.at(-1), "ArrowLeft did not wrap to the last tab");
  await page.keyboard.press("Home");
  assert.equal(await active(), ids[0], "Home did not move to the first tab");
  await page.keyboard.press("End");
  assert.equal(await active(), ids.at(-1), "End did not move to the last tab");
  assert.equal(await selected(), startSelected, "focus movement changed aria-selected");
  assert.equal(panelRequests, startCount, "focus movement fetched panel data");

  // Enter activates the focused tab (pick one that differs from the selected tab).
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowRight");
  const beforeEnter = panelRequests;
  await page.keyboard.press("Enter");
  assert.notEqual(await selected(), startSelected, "Enter did not activate the focused tab");
  await delay(600);
  assert.ok(panelRequests >= beforeEnter, "panel counter went backwards");

  // Space activates another tab.
  const afterEnter = await selected();
  await tabs.nth((ids.indexOf(afterEnter ?? "") + 1) % ids.length).focus();
  await page.keyboard.press(" ");
  await delay(300);
  assert.notEqual(await selected(), afterEnter, "Space did not activate the focused tab");

  // Escape is not a trap: Tab still leaves the list.
  await tabs.first().focus();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Tab");
  const outside = await page.evaluate(() => !document.querySelector('[role="tablist"]')?.contains(document.activeElement));
  assert.equal(outside, true, "Tab did not leave the tablist");

  // Shift+Tab returns to the selected tab.
  await page.keyboard.press("Shift+Tab");
  const back = await active();
  assert.equal(back, await selected(), `Shift+Tab returned to ${back}, not the selected tab`);

  // Pointer still works.
  const target = ids[(ids.indexOf(back ?? "") + 1) % ids.length];
  await tabs.nth(ids.indexOf(target)).click();
  assert.equal(await selected(), target, "pointer click did not activate the tab");

  console.log(`PASS extensions tabs: manual activation, wrap, Home/End, Enter/Space, exit + Shift+Tab, pointer (${ids.length} tabs)`);
} finally {
  await browser?.close();
  if (preview && preview.exitCode === null) { preview.kill("SIGTERM"); await once(preview, "exit"); }
  backend.closeAllConnections(); backend.close();
}
