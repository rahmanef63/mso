// Window shell regressions: six independent checks for shell bugs that users see at
// 1280x800 with a real owner session.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.
// The suite fails closed and reports every check, then exits non-zero if any failed.
//
// Contract covered here:
//   1. The floating Apple device switcher is gone from the desktop shell.
//   2. Feature roots render flat inside the window body: Devices has no painted box,
//      Files is edge-to-edge, and both roots are direct children of .win-body.
//   3. Minimize really hides the window frame and the dock/taskbar chip restores it.
//   4. Desktop icon art is a transparent frame filled by its image.
//   5. Dragging a desktop widget persists the enabled order and survives a reload.
//   6. Dragging a desktop icon persists the icon order and survives a reload.

import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { launchChromium } from "./_browser-launch.mjs";

const ownerSession = { authenticated: true, deviceId: "fixture-owner-0001", deviceLabel: "Owner fixture", role: "owner" };
const stats = { cpu: { pct: 12, cores: 4 }, mem: { used: 1, total: 2 }, disk: { used: 1, total: 2 }, uptime: 1 };
const devices = {
  pending: {},
  approved: { "fixture-owner-0001": { label: "Owner fixture", ip: "127.0.0.1", role: "owner", approvedAt: 1_700_000_000_000 } },
};
const filesListing = {
  path: "/home/fixture",
  parent: "/home",
  roots: [{ label: "Home", path: "/home/fixture" }],
  entries: [],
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
  else if (url.pathname === "/api/v1/fs/list") res.end(JSON.stringify(filesListing));
  else if (url.pathname === "/api/prefs") res.end(JSON.stringify({ tweaks: {}, quicklinks: [], updatedAt: Date.now() }));
  else if (url.pathname === "/api/mcp/tokens") res.end(JSON.stringify({ enabled: false, tokens: [] }));
  else if (url.pathname === "/api/mcp/activity") res.end(JSON.stringify({ entries: [] }));
  else { res.statusCode = 404; res.end("{}"); }
});

const seed = (page) => page.addInitScript(() => {
  localStorage.setItem("mso:onboarding:v1", "done");
  localStorage.setItem("sv:shell", JSON.stringify({ desktop: "macos", mobile: "ios" }));
});

const WIDGET_STORAGE_KEY = "mso:desktop-widgets";
const ICON_ORDER_STORAGE_KEY = "mso:desktop-icon-order";

function parseWidgetOrder(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.filter((id) => typeof id === "string");
    if (parsed && Array.isArray(parsed.enabled)) return parsed.enabled.filter((id) => typeof id === "string");
  } catch {
    // A corrupt blob is the bug under test, not a parse crash in the test.
  }
  return null;
}

// The icon order storage shape is still being fixed in parallel, so accept a bare
// array or a small set of object wrappers, and accept string ids or {app} records.
function parseIconOrder(raw) {
  if (!raw) return null;
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = raw.split(",").map((part) => part.trim()).filter(Boolean);
  }
  const list = Array.isArray(parsed)
    ? parsed
    : ["order", "icons", "apps", "enabled", "items"]
        .map((key) => (parsed && typeof parsed === "object" ? parsed[key] : undefined))
        .find((value) => Array.isArray(value));
  if (!Array.isArray(list)) return null;
  return list
    .map((entry) => {
      if (typeof entry === "string") return entry;
      if (entry && typeof entry === "object" && typeof entry.app === "string") return entry.app;
      return null;
    })
    .filter(Boolean);
}

const readStorage = (page, key) => page.evaluate((storageKey) => localStorage.getItem(storageKey), key);

function isTransparent(value) {
  const normalized = String(value ?? "").replace(/\s+/g, "").toLowerCase();
  return normalized === "transparent" || normalized === "rgba(0,0,0,0)" || normalized === "rgb(0,0,0,0)";
}

function zeroPadding(styles) {
  return [styles.paddingTop, styles.paddingRight, styles.paddingBottom, styles.paddingLeft]
    .every((value) => value === "0px");
}

function paddingLabel(styles) {
  return `${styles.paddingTop} ${styles.paddingRight} ${styles.paddingBottom} ${styles.paddingLeft}`;
}

// Primary drag path. Playwright's dragTo drives a real mouse gesture and also enables
// Chromium's native drag interception, so it covers pointer-handler and HTML5 drop code.
async function dragOnce(page, source, target) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  await source.dragTo(target, { force: true });
}

// Fallback for pointer-only implementations: explicit moves with a drag threshold.
async function pointerDrag(page, source, target) {
  const sourceBox = await source.boundingBox();
  const targetBox = await target.boundingBox();
  assert.ok(sourceBox && targetBox, "drag source and target must both be laid out");
  const startX = sourceBox.x + sourceBox.width / 2;
  const startY = sourceBox.y + sourceBox.height / 2;
  const endX = targetBox.x + targetBox.width / 2;
  const endY = targetBox.y + targetBox.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 8, startY + 8, { steps: 3 });
  await page.mouse.move(endX, endY, { steps: 16 });
  await page.mouse.up();
}

// Run a drag, then retry with the pointer path when the first gesture changed nothing.
async function dragUntilChanged(page, source, target, readOrder, beforeOrder) {
  let after = beforeOrder;
  try {
    await dragOnce(page, source, target);
    await delay(400);
    after = await readOrder();
  } catch {
    // Fall through to the explicit pointer gesture.
  }
  const changed = after && JSON.stringify(after) !== JSON.stringify(beforeOrder);
  if (changed) return after;
  await pointerDrag(page, source, target);
  await delay(500);
  return readOrder();
}

async function widgetDragHandle(card) {
  const candidates = [
    "[data-widget-drag-handle]",
    "[data-widget-drag]",
    "[data-drag-handle]",
    "[data-drag]",
    ".widget-drag-handle",
    ".widget-drag",
    ".widget-grip",
    ".widget-handle",
    '[aria-label^="Drag "]',
    '[aria-label*="drag" i]',
    '[aria-label*="move" i]',
    '[title^="Drag "]',
    '[title*="drag" i]',
    '[title*="move" i]',
  ];
  for (const selector of candidates) {
    const candidate = card.locator(selector).first();
    if ((await candidate.count()) > 0 && (await candidate.isVisible())) return candidate;
  }
  // Before the fix lands there is no handle to find; the head is the natural drag
  // origin, so the failure reports "order did not persist" instead of "no selector".
  return card.locator(".widget-head").first();
}

const results = [];
async function check(label, fn) {
  try {
    await fn();
    results.push({ label, ok: true });
    console.log(`PASS ${label}`);
  } catch (error) {
    results.push({ label, ok: false, reason: error?.message ?? String(error) });
    console.error(`FAIL ${label}: ${error?.message ?? error}`);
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
    { cwd: process.cwd(), env: { ...process.env, MSO_SVELTE_API_ORIGIN: `http://127.0.0.1:${backend.address().port}` }, stdio: ["ignore", "pipe", "pipe"] },
  );
  preview.stdout.on("data", (chunk) => { output += chunk; });
  preview.stderr.on("data", (chunk) => { output += chunk; });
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

  async function openSeededPage({ expectWidgets = false } = {}) {
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await seed(page);
    await page.goto(base);
    await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
    await page.getByRole("navigation", { name: "Workspace apps" }).waitFor({ timeout: 20_000 });
    await page.locator(".desktop-icon-tile").first().waitFor({ state: "visible", timeout: 20_000 });
    if (expectWidgets) {
      await page.locator(".widget-card").nth(1).waitFor({ state: "visible", timeout: 20_000 });
    }
    return page;
  }

  // 1. Floating device switcher removal.
  await check("1. no floating device switcher", async () => {
    const page = await openSeededPage();
    try {
      await delay(400);
      const count = await page.locator("[data-apple-device-switcher], .aos-switcher-pill").count();
      assert.equal(
        count,
        0,
        `floating device switcher must be gone at 1280x800, found ${count} node(s) matching `
          + "[data-apple-device-switcher] or .aos-switcher-pill (bug: floating device switcher)",
      );
    } finally {
      await page.close();
    }
  });

  // 2a. Devices root is flat and direct.
  await check("2a. Devices root is a direct, unpainted child of .win-body", async () => {
    const page = await openSeededPage();
    try {
      await page.locator('.desktop-icon-tile[data-app="devices"]').click();
      const root = page.locator('[data-devices-state="ready"]');
      await root.waitFor({ state: "visible", timeout: 20_000 });

      const direct = await page.locator(".win-body > [data-devices-state='ready']").count();
      assert.equal(
        direct,
        1,
        `Devices root section must be a direct child of .win-body, found ${direct} direct match(es) `
          + "(bug: nested feature shell)",
      );

      const styles = await root.evaluate((el) => {
        const computed = getComputedStyle(el);
        return {
          background: computed.backgroundColor,
          borderTopWidth: computed.borderTopWidth,
          paddingTop: computed.paddingTop,
          paddingRight: computed.paddingRight,
          paddingBottom: computed.paddingBottom,
          paddingLeft: computed.paddingLeft,
        };
      });
      assert.ok(
        isTransparent(styles.background),
        `Devices root must paint no background, got ${styles.background} (bug: feature root box)`,
      );
      assert.equal(
        styles.borderTopWidth,
        "0px",
        `Devices root must have no top border, got ${styles.borderTopWidth} (bug: feature root box)`,
      );
      assert.ok(
        zeroPadding(styles),
        `Devices root must have zero padding, got ${paddingLabel(styles)} (bug: feature root padding)`,
      );
    } finally {
      await page.close();
    }
  });

  // 2b. Files shell is edge-to-edge in the window body.
  await check("2b. Files shell is a direct child and .win-body is edge-to-edge", async () => {
    const page = await openSeededPage();
    try {
      await page.locator('.desktop-icon-tile[data-app="files"]').click();
      const shell = page.locator(".files-shell");
      await shell.waitFor({ state: "visible", timeout: 20_000 });

      const direct = await page.locator(".win-body > .files-shell").count();
      assert.equal(
        direct,
        1,
        `Files shell must be a direct child of .win-body, found ${direct} direct match(es) `
          + "(bug: nested feature shell)",
      );

      const body = page.locator(".win-body").filter({ has: page.locator(".files-shell") }).first();
      const styles = await body.evaluate((el) => {
        const computed = getComputedStyle(el);
        return {
          paddingTop: computed.paddingTop,
          paddingRight: computed.paddingRight,
          paddingBottom: computed.paddingBottom,
          paddingLeft: computed.paddingLeft,
        };
      });
      assert.ok(
        zeroPadding(styles),
        `.win-body must add no padding around Files (edge-to-edge), got ${paddingLabel(styles)} `
          + "(bug: files window padding). Inner Files padding is not asserted.",
      );
    } finally {
      await page.close();
    }
  });

  // 3. Minimize hides the frame and the chip restores it.
  await check("3. minimize hides the frame and the minimized chip restores it", async () => {
    const page = await openSeededPage();
    try {
      await page.locator('.desktop-icon-tile[data-app="devices"]').click();
      await page.locator('[data-devices-state="ready"]').waitFor({ state: "visible", timeout: 20_000 });
      const frame = page.locator('.win-frame[data-win-app="devices"]');
      await frame.waitFor({ state: "visible", timeout: 15_000 });

      await frame.locator('button[aria-label^="Minimize "]').click();
      await delay(250);
      const failures = [];
      if (await frame.isVisible()) {
        failures.push("minimized window frame is still visible (bug: minimize does not hide the window)");
      }

      const chip = page.locator(".minimized-chip").first();
      const chipVisible = (await chip.count()) > 0 && (await chip.isVisible());
      if (!chipVisible) failures.push("no visible minimized chip in the dock/taskbar after minimize (bug: minimize chip)");
      else {
        await chip.click();
        await delay(250);
        if (!(await frame.isVisible())) {
          failures.push("clicking the minimized chip did not restore the window frame (bug: restore from minimize)");
        }
      }
      assert.equal(failures.length, 0, failures.join("; "));
    } finally {
      await page.close();
    }
  });

  // 4. Icon art is a transparent frame filled by the image.
  await check("4. Inspector icon art is transparent and filled by its image", async () => {
    const page = await openSeededPage();
    try {
      const art = page.locator('[data-app="inspector"] .desktop-icon-art');
      await art.waitFor({ state: "visible", timeout: 10_000 });
      const measured = await art.evaluate((el) => {
        const img = el.querySelector("img");
        const artRect = el.getBoundingClientRect();
        const imgRect = img?.getBoundingClientRect() ?? null;
        return {
          background: getComputedStyle(el).backgroundColor,
          backgroundImage: getComputedStyle(el).backgroundImage,
          art: { width: artRect.width, height: artRect.height },
          img: imgRect ? { width: imgRect.width, height: imgRect.height } : null,
          objectFit: img ? getComputedStyle(img).objectFit : null,
        };
      });

      assert.ok(measured.img, "Inspector icon art has no img child (bug: icon art not filled)");
      assert.ok(
        isTransparent(measured.background),
        `Inspector icon art must have a transparent backgroundColor, got ${measured.background} `
          + "(bug: icon art fill)",
      );
      // The brief's backgroundColor check alone cannot see `background: linear-gradient(...)`,
      // which is exactly the fallback tile that paints around the transparent icon edges.
      assert.equal(
        measured.backgroundImage,
        "none",
        `Inspector icon art must not paint a fallback gradient behind its image, got `
          + `${measured.backgroundImage} (bug: icon art fill)`,
      );
      assert.ok(
        Math.abs(measured.img.width - measured.art.width) <= 1,
        `Inspector icon image must fill the art width within 1px, got img ${measured.img.width}px `
          + `vs art ${measured.art.width}px (bug: icon art fill)`,
      );
      assert.ok(
        Math.abs(measured.img.height - measured.art.height) <= 1,
        `Inspector icon image must fill the art height within 1px, got img ${measured.img.height}px `
          + `vs art ${measured.art.height}px (bug: icon art fill)`,
      );
      assert.ok(
        measured.objectFit === "cover" || measured.objectFit === "contain",
        `Inspector icon image object-fit must be cover or contain, got ${measured.objectFit} `
          + "(bug: icon art fill)",
      );
    } finally {
      await page.close();
    }
  });

  // 5. Widget drag order persists and survives a reload.
  await check("5. widget drag order persists across reload", async () => {
    const page = await openSeededPage({ expectWidgets: true });
    try {
      const beforeRaw = await readStorage(page, WIDGET_STORAGE_KEY);
      const beforePersisted = parseWidgetOrder(beforeRaw);
      const beforeRendered = await page.locator(".widget-card").evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-widget")).filter(Boolean));
      const beforeOrder = beforePersisted && beforePersisted.length > 0 ? beforePersisted : beforeRendered;
      assert.ok(
        beforeOrder.length >= 2,
        `widget reorder needs at least two cards, saw order ${JSON.stringify(beforeOrder)} (bug: widget reorder)`,
      );

      const firstCard = page.locator(".widget-card").first();
      const lastCard = page.locator(".widget-card").last();
      const handle = await widgetDragHandle(firstCard);
      const afterOrder = await dragUntilChanged(
        page,
        handle,
        lastCard,
        async () => parseWidgetOrder(await readStorage(page, WIDGET_STORAGE_KEY)),
        beforeOrder,
      );

      assert.ok(
        Array.isArray(afterOrder) && afterOrder.length > 0,
        `widget drag did not persist mso:desktop-widgets.enabled, got ${JSON.stringify(afterOrder)} `
          + "(bug: widget reorder persistence)",
      );
      assert.notDeepEqual(
        afterOrder,
        beforeOrder,
        `widget drag did not change the persisted enabled order; both are ${JSON.stringify(beforeOrder)} `
          + "(bug: widget reorder persistence)",
      );

      await page.reload();
      await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
      await page.locator(".widget-card").nth(1).waitFor({ state: "visible", timeout: 20_000 });
      const renderedAfterReload = await page.locator(".widget-card").evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-widget")).filter(Boolean));
      assert.deepEqual(
        renderedAfterReload,
        afterOrder,
        `widget card order after reload must match the persisted enabled order; rendered `
          + `${JSON.stringify(renderedAfterReload)} vs saved ${JSON.stringify(afterOrder)} `
          + "(bug: widget reorder persistence)",
      );
    } finally {
      await page.close();
    }
  });

  // 6. Desktop icon drag order persists and survives a reload.
  await check("6. desktop icon drag order persists across reload", async () => {
    const page = await openSeededPage();
    try {
      const beforeRaw = await readStorage(page, ICON_ORDER_STORAGE_KEY);
      const beforePersisted = parseIconOrder(beforeRaw);
      const beforeRendered = await page.locator(".desktop-icon-tile").evaluateAll((tiles) =>
        tiles.map((tile) => tile.getAttribute("data-app")).filter(Boolean));
      const beforeOrder = beforePersisted && beforePersisted.length > 0 ? beforePersisted : beforeRendered;
      assert.ok(
        beforeOrder.length >= 2,
        `icon reorder needs at least two tiles, saw order ${JSON.stringify(beforeOrder)} (bug: icon reorder)`,
      );

      const tiles = page.locator(".desktop-icon-tile");
      const source = tiles.first();
      const target = tiles.nth(Math.min(2, beforeRendered.length - 1));
      const afterOrder = await dragUntilChanged(
        page,
        source,
        target,
        async () => parseIconOrder(await readStorage(page, ICON_ORDER_STORAGE_KEY)),
        beforeOrder,
      );

      assert.ok(
        Array.isArray(afterOrder) && afterOrder.length > 0,
        `icon drag did not persist mso:desktop-icon-order, got ${JSON.stringify(afterOrder)} `
          + "(bug: icon reorder persistence)",
      );
      assert.notDeepEqual(
        afterOrder,
        beforeOrder,
        `icon drag did not change the persisted order; both are ${JSON.stringify(beforeOrder)} `
          + "(bug: icon reorder persistence)",
      );

      await page.reload();
      await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
      await page.locator(".desktop-icon-tile").first().waitFor({ state: "visible", timeout: 20_000 });
      const firstRendered = await page.locator(".desktop-icon-tile").first().getAttribute("data-app");
      assert.equal(
        firstRendered,
        afterOrder[0],
        `first rendered desktop icon must match the saved order after reload; rendered ${firstRendered} `
          + `vs saved ${afterOrder[0]} in ${JSON.stringify(afterOrder)} (bug: icon reorder persistence)`,
      );
    } finally {
      await page.close();
    }
  });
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
console.log("\nWindow shell regression summary:");
for (const result of results) {
  console.log(`${result.ok ? "PASS" : "FAIL"} ${result.label}${result.ok ? "" : `\n     ${result.reason}`}`);
}
if (failed.length > 0) {
  console.error(`\n${failed.length} of ${results.length} window shell checks failed.`);
  process.exitCode = 1;
} else {
  console.log(`\nAll ${results.length} window shell checks passed.`);
}
