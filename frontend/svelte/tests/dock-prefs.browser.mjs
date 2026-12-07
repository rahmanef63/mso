import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Wired dock preferences, measured on the real dock at 1440 with synthetic state.
//   auto + magnify on   -> icons at the fitted 52px and hovering grows them
//   small + magnify off -> icons at 40px and hovering changes nothing
//   reduced motion      -> magnify on but hovering changes nothing
// Responsive fit is preserved because a named size can never exceed the fit.

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };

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
  else if (url.pathname === "/api/v1/sys/stats") res.end(JSON.stringify(stats));
  else if (url.pathname === "/api/mcp/tokens") res.end(JSON.stringify({ enabled: true, maxScope: "read", toolset: { toolCount: 61, version: "t" }, tokens: [] }));
  else if (url.pathname === "/api/mcp/activity") res.end(JSON.stringify({ entries: [] }));
  else { res.statusCode = 404; res.end("{}"); }
});

const seed = (page, prefs) => page.addInitScript((p) => {
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", dockPosition: "bottom", dockVisibility: "always", ...p }));
}, prefs);

async function widths(page) {
  return page.evaluate(() => [...document.querySelectorAll('nav[aria-label="Workspace apps"] button.macos-dock-btn')]
    .map((b) => Math.round(b.getBoundingClientRect().width)));
}

async function hoverFirst(page) {
  const box = await page.locator('nav[aria-label="Workspace apps"] button.macos-dock-btn').first().boundingBox();
  assert.ok(box, "dock button has no box");
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.move(box.x + box.width / 2 + 2, box.y + box.height / 2);
  await delay(400);
}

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
    try { listening = (await fetch(base)).ok; } catch { /* startup */ }
    if (listening) break;
    await delay(100);
  }
  assert.ok(listening, output);
  browser = await launchChromium();

  // 1) auto + magnify on: fitted 52px, hover grows the hovered icon.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await seed(page, { dockSize: "auto", dockMagnify: true });
    await page.goto(base);
    await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
    await delay(500);
    const rest = await widths(page);
    assert.ok(rest.length >= 3, "dock buttons missing");
    assert.equal(rest[0], 52, `auto rest width ${rest[0]}`);
    await hoverFirst(page);
    const hovered = await widths(page);
    assert.ok(hovered[0] > 52, `hover should grow the icon, got ${hovered[0]}`);
    assert.ok(hovered[1] > 52, `neighbours should grow too, got ${hovered[1]}`);
    console.log(`PASS dock prefs auto/magnify:on rest=${rest[0]} hover=${hovered.slice(0, 3).join(",")}`);
    await page.close();
  }

  // 2) small + magnify off: 40px and no growth on hover.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await seed(page, { dockSize: "small", dockMagnify: false });
    await page.goto(base);
    await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
    await delay(500);
    const rest = await widths(page);
    assert.equal(rest[0], 40, `small rest width ${rest[0]}`);
    await hoverFirst(page);
    const hovered = await widths(page);
    assert.deepEqual(hovered, rest, "magnify:false must not resize on hover");
    console.log(`PASS dock prefs small/magnify:off rest=${rest[0]} hover=${hovered[0]} unchanged`);
    await page.close();
  }

  // 3) reduced motion: magnify on, but no growth.
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await seed(page, { dockSize: "auto", dockMagnify: true });
    await page.goto(base);
    await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
    await delay(500);
    const rest = await widths(page);
    await hoverFirst(page);
    const hovered = await widths(page);
    assert.deepEqual(hovered, rest, "reduced motion must not magnify");
    console.log(`PASS dock prefs reduced-motion rest=${rest[0]} hover=${hovered[0]} unchanged`);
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
