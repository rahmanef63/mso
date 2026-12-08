// Shared fixture for the Windows Files containment journey.
//
// Own synthetic owner backend, a 40-entry /api/v1/fs/list response, a vite preview and
// the measurement helpers. Kept apart from the assertions so every file stays under the
// architecture line ratchet.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

export const VIEWPORT = { width: 1280, height: 800 };
export const ENTRY_COUNT = 40;
export { delay };

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };
const devices = {
  pending: {},
  approved: { "fixture-owner-0001": { label: "Owner fixture", ip: "127.0.0.1", role: "owner", approvedAt: 1_700_000_000_000 } },
};

let entryCount = 0;
export function setEntryCount(count) {
  entryCount = count;
}

function filesListing() {
  return {
    path: "/home/fixture",
    parent: "/home",
    roots: [{ label: "Home", path: "/home/fixture" }],
    entries: Array.from({ length: entryCount }, (_, i) => ({
      name: `fixture-entry-${String(i + 1).padStart(2, "0")}.txt`,
      kind: "file",
      size: 1024 + i * 37,
      ext: "txt",
      mime: "text/plain",
      mtime: 1_700_000_000_000 + i * 60_000,
    })),
  };
}

export async function freeLoopbackPort() {
  const probe = createNetServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address();
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

function createFixtureBackend() {
  return createServer((req, res) => {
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
}

export const seed = (page) => page.addInitScript(() => {
  localStorage.setItem("mso:onboarding:v1", "done");
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: "windows", mobile: "ios" }));
});

/** Every number the assertions need, read from the real rendered window. */
export const measure = (page) => page.evaluate(() => {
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

export async function startFixture() {
  const backend = createFixtureBackend();
  backend.listen(0, "127.0.0.1");
  await once(backend, "listening");
  const previewPort = await freeLoopbackPort();
  let output = "";
  const preview = spawn(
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
  const browser = await launchChromium();
  return {
    browser,
    base,
    async stop() {
      await browser.close();
      if (preview.exitCode === null) {
        preview.kill("SIGTERM");
        await once(preview, "exit");
      }
      backend.closeAllConnections();
      backend.close();
    },
  };
}

export function createChecker() {
  const results = [];
  async function check(label, fn) {
    try {
      await fn();
      results.push({ label, ok: true });
      console.log(`PASS ${label}`);
    } catch (error) {
      const reason = error?.message ?? String(error);
      results.push({ label, ok: false, reason });
      console.log(`FAIL ${label}: ${reason}`);
    }
  }
  return {
    check,
    finish() {
      const failed = results.filter((result) => !result.ok);
      console.log(`\nWindows Files containment: ${results.length - failed.length}/${results.length} assertions passed.`);
      if (failed.length > 0) {
        for (const result of failed) console.log(`FAIL ${result.label}: ${result.reason}`);
        process.exitCode = 1;
      }
    },
  };
}
