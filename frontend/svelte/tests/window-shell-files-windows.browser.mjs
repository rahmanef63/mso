// Windows Files shell containment: the Explorer variant fills the window body and owns
// its own scroll.
//
// Regression: adb67203 made Files edge-to-edge in every shell. macOS Finder already
// bounded its layout to the window body, but the Windows Explorer variant let
// .files-shell grow with the directory: an empty folder left a blank strip below the
// status bar, and 40 entries pushed the command bar and status bar out of the window
// while .win-body owned the only scrollbar.
//
// Self-contained on purpose: own synthetic owner fixture (including the 40-entry
// /api/v1/fs/list response), own vite preview, one PASS/FAIL line per assertion, and a
// non-zero exit code when any assertion fails.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

const VIEWPORT = { width: 1280, height: 800 };
const ENTRY_COUNT = 40;

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };
const devices = {
  pending: {},
  approved: { "fixture-owner-0001": { label: "Owner fixture", ip: "127.0.0.1", role: "owner", approvedAt: 1_700_000_000_000 } },
};

let entryCount = 0;
const fixtureEntries = () => Array.from({ length: entryCount }, (_, i) => ({
  name: `fixture-entry-${String(i + 1).padStart(2, "0")}.txt`,
  kind: "file",
  size: 1024 + i * 37,
  ext: "txt",
  mime: "text/plain",
  mtime: 1_700_000_000_000 + i * 60_000,
}));
const filesListing = () => ({
  path: "/home/fixture",
  parent: "/home",
  roots: [{ label: "Home", path: "/home/fixture" }],
  entries: fixtureEntries(),
});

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
  else if (url.pathname === "/api/v1/fs/list") res.end(JSON.stringify(filesListing()));
  else if (url.pathname === "/api/v1/fs/usage") res.end(JSON.stringify({ kind: "disk", used: 120, total: 480, ratio: 0.25 }));
  else if (url.pathname === "/__fixture/entries") {
    entryCount = Number(url.searchParams.get("count") ?? 0);
    res.end(JSON.stringify({ count: entryCount }));
  } else if (url.pathname === "/api/prefs") res.end(JSON.stringify({ tweaks: {}, quicklinks: [], updatedAt: Date.now() }));
  else if (url.pathname === "/api/mcp/tokens") res.end(JSON.stringify({ enabled: false, tokens: [] }));
  else if (url.pathname === "/api/mcp/activity") res.end(JSON.stringify({ entries: [] }));
  else { res.statusCode = 404; res.end("{}"); }
});

const seed = (page) => page.addInitScript(() => {
  localStorage.setItem("mso:onboarding:v1", "done");
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: "windows", mobile: "ios" }));
});

// Every number the assertions need, read from the real rendered window.
const measure = (page) => page.evaluate(() => {
  const box = (el) => {
    if (!el) return null;
    const b = el.getBoundingClientRect();
    return {
      top: Math.round(b.top * 10) / 10,
      bottom: Math.round(b.bottom * 10) / 10,
      left: Math.round(b.left * 10) / 10,
      right: Math.round(b.right * 10) / 10,
      height: Math.round(b.height * 10) / 10,
    };
  };
  const shell = document.querySelector(".files-shell.is-explorer");
  const body = shell?.closest(".win-body") ?? null;
  const status = shell?.querySelector(".explorer-statusbar") ?? null;
  const commandBar = shell?.querySelector(".explorer-cmdbar") ?? null;
  const main = shell?.querySelector(".files-main") ?? null;
  const viewportHeight = window.innerHeight;
  return {
    shell: box(shell),
    body: box(body),
    status: box(status),
    commandBar: box(commandBar),
    main: box(main),
    statusVisible: status ? status.getBoundingClientRect().top < viewportHeight
      && status.getBoundingClientRect().bottom > 0 : false,
    bodyScroll: body ? { scrollHeight: body.scrollHeight, clientHeight: body.clientHeight } : null,
    mainScroll: main ? { scrollHeight: main.scrollHeight, clientHeight: main.clientHeight } : null,
    doc: {
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
      scrollHeight: document.documentElement.scrollHeight,
      clientHeight: document.documentElement.clientHeight,
    },
  };
});

const results = [];
async function check(label, fn) {
  try {
    await fn();
    results.push({ label, ok: true });
    console.log(`PASS ${label}`);
  } catch (error) {
    results.push({ label, ok: false, reason: error?.message ?? String(error) });
    console.log(`FAIL ${label}: ${error?.message ?? error}`);
  }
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
    {
      cwd: process.cwd(),
      env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  preview.stdout.on("data", (chunk) => { output += chunk; });
  preview.stderr.on("data", (chunk) => { output += chunk; });
  const base = `http://127.0.0.1:${previewPort}`;
  let listening = false;
  for (const deadline = Date.now() + 30_000; Date.now() < deadline;) {
    if (preview.exitCode !== null) throw new Error(`preview exited: ${output}`);
    try { listening = (await fetch(base)).ok; } catch { /* still starting */ }
    if (listening) break;
    await delay(100);
  }
  assert.ok(listening, `vite preview did not start: ${output}`);
  browser = await launchChromium();

  const page = await browser.newPage({ viewport: VIEWPORT });
  await seed(page);
  await page.goto(base);
  await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
  await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
  await page.locator('.desktop-icon-tile[data-app="files"]').click();
  await page.locator(".files-shell.is-explorer").waitFor({ state: "visible", timeout: 20_000 });
  await page.locator("[data-files-state='ready']").waitFor({ state: "visible", timeout: 20_000 });
  await delay(400);

  // 1. Empty directory: the shell fills the edge-to-edge window body and the status
  //    bar sits at its bottom, with no blank strip underneath.
  {
    const empty = await measure(page);
    assert.ok(empty.shell && empty.body && empty.status && empty.commandBar && empty.main,
      "Files Explorer shell, window body, command bar, status bar and files-main must all render");

    await check("empty: Files shell is a direct child of an edge-to-edge .win-body", async () => {
      const direct = await page.locator(".win-body.edge-to-edge > .files-shell.is-explorer").count();
      assert.equal(direct, 1, `expected one edge-to-edge Files root, found ${direct}`);
    });

    await check("empty: .files-shell fills the window body height", async () => {
      assert.ok(
        empty.shell.height >= empty.body.height - 1,
        `.files-shell is ${empty.shell.height}px inside a ${empty.body.height}px .win-body`,
      );
      assert.ok(
        empty.shell.bottom <= empty.body.bottom + 1,
        `.files-shell bottom ${empty.shell.bottom} overflows .win-body bottom ${empty.body.bottom}`,
      );
    });

    await check("empty: status bar stays inside the window body", async () => {
      assert.ok(
        empty.status.bottom <= empty.body.bottom + 1,
        `.explorer-statusbar bottom ${empty.status.bottom} exceeds .win-body bottom ${empty.body.bottom}`,
      );
      assert.ok(empty.statusVisible, "status bar is clipped out of the window");
    });

    await check("empty: no blank strip below the status bar", async () => {
      const strip = Math.round((empty.shell.bottom - empty.status.bottom) * 10) / 10;
      const windowStrip = Math.round((empty.body.bottom - empty.status.bottom) * 10) / 10;
      assert.ok(strip >= 0, `status bar overhangs the shell by ${-strip}px`);
      assert.ok(strip <= 12, `${strip}px of shell remains below the status bar`);
      assert.ok(
        windowStrip <= 12,
        `${windowStrip}px of blank window body remains below the status bar`,
      );
    });

    await check("empty: command bar stays inside the window body", async () => {
      assert.ok(
        empty.commandBar.top >= empty.body.top - 1 && empty.commandBar.bottom <= empty.body.bottom + 1,
        `command bar ${empty.commandBar.top}..${empty.commandBar.bottom} is outside `
          + `.win-body ${empty.body.top}..${empty.body.bottom}`,
      );
    });

    await check("empty: .win-body does not own the scrollbar", async () => {
      assert.ok(empty.bodyScroll, ".win-body not found");
      assert.ok(
        empty.bodyScroll.scrollHeight <= empty.bodyScroll.clientHeight + 1,
        `.win-body scrollHeight ${empty.bodyScroll.scrollHeight} > clientHeight ${empty.bodyScroll.clientHeight}`,
      );
    });

    await check("empty: document has no overflow", async () => {
      assert.ok(
        empty.doc.scrollWidth <= empty.doc.clientWidth + 1 && empty.doc.scrollHeight <= empty.doc.clientHeight + 1,
        `document overflow ${empty.doc.scrollWidth}x${empty.doc.scrollHeight} `
          + `vs ${empty.doc.clientWidth}x${empty.doc.clientHeight}`,
      );
    });
  }

  // 2. Forty entries: the entry list scrolls inside .files-main while the command bar
  //    and the status bar stay pinned inside the window.
  entryCount = ENTRY_COUNT;
  await page.locator(".explorer-cmdbar").getByRole("button", { name: "Refresh", exact: true }).click();
  await page.waitForFunction(
    (count) => document.querySelectorAll(".files-shell .entry-row").length === count,
    ENTRY_COUNT,
    { timeout: 20_000 },
  );
  await delay(400);

  {
    const full = await measure(page);
    assert.ok(full.shell && full.body && full.status && full.commandBar && full.main,
      "Files Explorer shell, window body, command bar, status bar and files-main must all render");

    await check(`full: ${ENTRY_COUNT} rows render in the Explorer list`, async () => {
      const rows = await page.locator(".files-shell .entry-row").count();
      assert.equal(rows, ENTRY_COUNT, `expected ${ENTRY_COUNT} rows, found ${rows}`);
    });

    await check("full: .files-shell still fills the window body height", async () => {
      assert.ok(
        full.shell.height >= full.body.height - 1,
        `.files-shell is ${full.shell.height}px inside a ${full.body.height}px .win-body`,
      );
      assert.ok(
        full.shell.bottom <= full.body.bottom + 1,
        `.files-shell bottom ${full.shell.bottom} overflows .win-body bottom ${full.body.bottom}`,
      );
    });

    await check("full: .files-main owns the vertical scroll", async () => {
      assert.ok(full.mainScroll, ".files-main not found");
      assert.ok(
        full.mainScroll.scrollHeight > full.mainScroll.clientHeight,
        `.files-main scrollHeight ${full.mainScroll.scrollHeight} <= clientHeight ${full.mainScroll.clientHeight}`,
      );
    });

    await check("full: .win-body does not own the scrollbar", async () => {
      assert.ok(full.bodyScroll, ".win-body not found");
      assert.ok(
        full.bodyScroll.scrollHeight <= full.bodyScroll.clientHeight + 1,
        `.win-body scrollHeight ${full.bodyScroll.scrollHeight} > clientHeight ${full.bodyScroll.clientHeight}`,
      );
    });

    await check("full: command bar stays inside the window body", async () => {
      assert.ok(
        full.commandBar.top >= full.body.top - 1 && full.commandBar.bottom <= full.body.bottom + 1,
        `command bar ${full.commandBar.top}..${full.commandBar.bottom} is outside `
          + `.win-body ${full.body.top}..${full.body.bottom}`,
      );
    });

    await check("full: status bar stays visible at the bottom of the window", async () => {
      assert.ok(
        full.status.bottom <= full.body.bottom + 1,
        `.explorer-statusbar bottom ${full.status.bottom} exceeds .win-body bottom ${full.body.bottom}`,
      );
      assert.ok(full.statusVisible, "status bar is clipped out of the window");
      const strip = Math.round((full.shell.bottom - full.status.bottom) * 10) / 10;
      const windowStrip = Math.round((full.body.bottom - full.status.bottom) * 10) / 10;
      assert.ok(strip <= 12, `${strip}px of shell remains below the status bar`);
      assert.ok(windowStrip <= 12, `${windowStrip}px of blank window body remains below the status bar`);
    });

    await check("full: document has no overflow", async () => {
      assert.ok(
        full.doc.scrollWidth <= full.doc.clientWidth + 1 && full.doc.scrollHeight <= full.doc.clientHeight + 1,
        `document overflow ${full.doc.scrollWidth}x${full.doc.scrollHeight} `
          + `vs ${full.doc.clientWidth}x${full.doc.clientHeight}`,
      );
    });

    await check("full: status bar survives scrolling the entry list to the bottom", async () => {
      await page.locator(".files-main").evaluate((el) => { el.scrollTop = el.scrollHeight; });
      await delay(150);
      const scrolled = await measure(page);
      assert.ok(scrolled.statusVisible, "status bar is clipped after scrolling the entry list");
      assert.ok(
        scrolled.status.bottom <= scrolled.body.bottom + 1,
        `.explorer-statusbar bottom ${scrolled.status.bottom} exceeds .win-body bottom ${scrolled.body.bottom} `
          + "after scrolling",
      );
      assert.ok(
        scrolled.mainScroll.scrollHeight > scrolled.mainScroll.clientHeight,
        "entry list stopped scrolling after the status bar check",
      );
    });
  }
} catch (error) {
  results.push({ label: "suite setup", ok: false, reason: error?.message ?? String(error) });
  console.log(`FAIL suite setup: ${error?.message ?? error}`);
} finally {
  await browser?.close();
  if (preview && preview.exitCode === null) {
    preview.kill("SIGTERM");
    await once(preview, "exit");
  }
  backend.closeAllConnections();
  backend.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\nWindows Files containment: ${results.length - failed.length}/${results.length} assertions passed.`);
if (failed.length > 0) {
  for (const result of failed) console.log(`FAIL ${result.label}: ${result.reason}`);
  process.exitCode = 1;
}
