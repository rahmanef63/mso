import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

// Shape and keyboard audit of the real dock at the three widths the shell supports,
// against the local candidate (39b303a) with synthetic state. The dock must stay
// inside the viewport, its icons must sit inside the fitted band, and the app
// buttons must be reachable and focusable. The prototype's size/magnify mapping is
// NOT wired to a preference yet, so seeding a dockSize hint must change nothing:
// that is what separates "sizing module exists" from "legacy prefs are read".

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1024 ** 3, total: 4 * 1024 ** 3 }, disk: { used: 2 * 1024 ** 3, total: 8 * 1024 ** 3 }, uptime: 3_660_000 };

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
  { name: "320", width: 320, height: 640 },
];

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
  else if (url.pathname === "/api/mcp/tokens") res.end(JSON.stringify({ enabled: true, maxScope: "read", toolset: { toolCount: 61, version: "test" }, tokens: [] }));
  else if (url.pathname === "/api/mcp/activity") res.end(JSON.stringify({ entries: [] }));
  else { res.statusCode = 404; res.end("{}"); }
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
    {
      cwd: process.cwd(),
      env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` },
      stdio: ["ignore", "pipe", "pipe"],
    },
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
  for (const viewport of VIEWPORTS) {
    const page = await browser.newPage({ viewport: { width: viewport.width, height: viewport.height }, colorScheme: "dark" });
    await page.addInitScript(() => {
      localStorage.setItem("sv:shell", JSON.stringify({
        desktop: "macos", mobile: "ios", dockPosition: "bottom",
        dockVisibility: "always", dockGrouped: false,
        // A v1-looking hint the sizing module understands but nothing reads yet.
        dockSize: "large", dockMagnify: false,
      }));
    });
    await page.goto(base);
    // Either shell may win: the desktop dock above 768px, the iOS home screen below.
    await page.waitForFunction(
      () => document.querySelector(".dock-shell") || document.querySelector(".ios-shell"),
      undefined,
      { timeout: 20_000 },
    );
    await delay(600);

    const audit = await page.evaluate(() => {
      const shell = document.querySelector(".dock-shell");
      const navEl = document.querySelector('nav[aria-label="Workspace apps"]');
      const dockButtons = navEl ? [...navEl.querySelectorAll("button.macos-dock-btn")] : [];
      const ios = document.querySelector(".ios-shell");
      const shellRect = shell?.getBoundingClientRect();
      return {
        mode: shell ? "desktop" : "mobile",
        iosPresent: Boolean(ios),
        shell: shellRect ? { left: Math.round(shellRect.left), right: Math.round(shellRect.right), bottom: Math.round(shellRect.bottom) } : null,
        iconWidths: dockButtons.map((b) => Math.round(b.getBoundingClientRect().width)),
        buttonCount: dockButtons.length,
        overflowX: document.documentElement.scrollWidth - window.innerWidth,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
      };
    });

    assert.ok(audit.overflowX <= 1, `page overflows by ${audit.overflowX}px at ${viewport.name}`);

    if (audit.mode === "desktop") {
      assert.ok(audit.shell, `no dock at ${viewport.name}`);
      assert.ok(audit.buttonCount >= 3, `dock rendered ${audit.buttonCount} app buttons at ${viewport.name}`);
      assert.ok(audit.shell.left >= -1 && audit.shell.right <= audit.innerWidth + 1, `dock escapes horizontally at ${viewport.name}: ${JSON.stringify(audit.shell)}`);
      assert.ok(audit.shell.bottom <= audit.innerHeight + 1, `dock escapes vertically at ${viewport.name}`);
      for (const w of audit.iconWidths) {
        assert.ok(w >= 38 && w <= 52, `icon ${w}px outside the fitted band at ${viewport.name}`);
      }

      const focused = await page.evaluate(() => {
        const btn = document.querySelector('nav[aria-label="Workspace apps"] button.macos-dock-btn');
        if (!btn) return null;
        btn.focus();
        const el = document.activeElement;
        const all = [...document.querySelectorAll('a[href],button,input,select,textarea,[tabindex]')]
          .filter((node) => !node.hasAttribute("disabled") && node.getAttribute("tabindex") !== "-1"
            && getComputedStyle(node).visibility !== "hidden" && getComputedStyle(node).display !== "none");
        return {
          ok: el === btn, tag: el?.tagName, label: el?.getAttribute("aria-label"),
          type: el?.getAttribute("type"), tabbables: all.length, dockIndex: all.indexOf(btn),
        };
      });
      assert.ok(focused, `no dock control at ${viewport.name}`);
      assert.equal(focused.ok, true, `dock control refused focus at ${viewport.name}`);
      assert.equal(focused.tag, "BUTTON");
      assert.ok(focused.label, `dock button has no accessible name at ${viewport.name}`);
      assert.equal(focused.type, "button");
      assert.ok(focused.dockIndex >= 0, "dock control is not a tab stop");

      await page.keyboard.press("Tab");
      const next = await page.evaluate(() => {
        const el = document.activeElement;
        const navEl = document.querySelector('nav[aria-label="Workspace apps"]');
        return { inside: Boolean(el && navEl?.contains(el)), label: el?.getAttribute("aria-label") ?? null };
      });
      assert.equal(next.inside, true, `Tab left the dock at ${viewport.name}`);

      console.log(`PASS dock ${viewport.name}: desktop buttons=${audit.buttonCount} icons=${audit.iconWidths.slice(0, 4).join(",")}… overflowX=${audit.overflowX} tabIndex=${focused.dockIndex}/${focused.tabbables} focus=${focused.label} next=${next.label}`);
    } else {
      // The mobile shell owns these widths; the desktop dock must be absent, and the
      // page must still not overflow. The seeded dockSize hint must change nothing.
      assert.equal(audit.iosPresent, true, `no mobile shell at ${viewport.name}`);
      assert.equal(audit.buttonCount, 0, `desktop dock leaked into the mobile shell at ${viewport.name}`);
      const mobileFocus = await page.evaluate(() => {
        const host = document.querySelector(".ios-shell");
        const btn = host?.querySelector("button");
        if (!btn) return null;
        btn.focus();
        return { ok: document.activeElement === btn, label: btn.getAttribute("aria-label") ?? btn.textContent?.trim().slice(0, 40) ?? null };
      });
      assert.ok(mobileFocus, `no focusable control in the mobile shell at ${viewport.name}`);
      assert.equal(mobileFocus.ok, true, `mobile control refused focus at ${viewport.name}`);
      console.log(`PASS dock ${viewport.name}: mobile shell (dock absent, as designed) overflowX=${audit.overflowX} focus=${mobileFocus.label}`);
    }
    await page.close();
  }

  // The mapping is wired now: a seeded dockSize must change the resting size, and only
  // downward (40 for "small" instead of the fitted 52).
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, colorScheme: "dark" });
    await page.addInitScript(() => {
      localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios", dockVisibility: "always", dockSize: "small" }));
    });
    await page.goto(base);
    await page.waitForFunction(() => document.querySelector(".dock-shell"), undefined, { timeout: 20_000 });
    await delay(600);
    const smallHint = await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Workspace apps"]');
      const b = nav?.querySelector("button.macos-dock-btn");
      return b ? Math.round(b.getBoundingClientRect().width) : null;
    });
    assert.equal(smallHint, 40, `dockSize "small" must render 40px, got ${smallHint}`);
    console.log(`PASS dock wiring: dockSize "small" renders ${smallHint}px (fitted base was 52)`);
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
