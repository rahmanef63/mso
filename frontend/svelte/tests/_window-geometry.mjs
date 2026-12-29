// Geometry probes and the breakpoint sweep for the first-open browser journey.
// Kept in a module so the journey file stays inside the architecture ratchet.

import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Record the first layout before the lazy menu and session check finish.
export const watchMonitorPosition = (page) => page.addInitScript(() => {
  const observer = new MutationObserver(() => {
    const card = document.querySelector(".os-desktop-stage .monitor-widget");
    if (!card) return;
    const { x, y } = card.getBoundingClientRect();
    window.initialMonitorPosition = { x, y };
    observer.disconnect();
  });
  observer.observe(document, { subtree: true, childList: true });
});

export const windowTitles = (page) => page.evaluate(() =>
  [...document.querySelectorAll("[aria-label$=' title bar']")].map((el) => el.getAttribute("aria-label")));

/** Icon cells and monitor card vs widget cards, icon column count, and the gap between the
 *  icon grid and the usable right edge (non-zero means a reserved band is still in force). */
export const measureDesktop = (page) => page.evaluate(() => {
  const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const intersect = (a, b) => {
    const w = Math.min(a.r, b.r) - Math.max(a.l, b.l);
    const h = Math.min(a.b, b.b) - Math.max(a.t, b.t);
    return w > 0.5 && h > 0.5 ? Math.round(w * h) : 0;
  };
  const icons = [...document.querySelectorAll(".desktop-icon-cell")].map(box);
  const monitor = [...document.querySelectorAll(".desktop-top-widgets")].map(box);
  const cards = [...document.querySelectorAll(".desktop-widget-layer .widget-card")].map(box);
  const hits = [];
  for (const i of icons) for (const c of cards) { const area = intersect(i, c); if (area) hits.push(area); }
  const iconHits = [];
  for (const [index, icon] of icons.entries()) {
    for (const other of [...monitor, ...icons.slice(index + 1)]) {
      const area = intersect(icon, other);
      if (area) iconHits.push(area);
    }
  }
  const monitorHits = [];
  for (const m of monitor) for (const c of cards) { const area = intersect(m, c); if (area) monitorHits.push(area); }
  const grid = document.querySelector(".desktop-icons");
  const layer = document.querySelector(".desktop-backdrop-layer");
  const paddingRight = layer ? parseFloat(getComputedStyle(layer).paddingRight) : 0;
  return {
    icons: icons.length,
    cards: cards.length,
    columns: new Set(icons.map((i) => Math.round(i.l))).size,
    hits,
    iconHits,
    monitorHits,
    gridLeft: grid ? Math.round(grid.getBoundingClientRect().left) : 0,
    usableLeft: layer ? Math.round(layer.getBoundingClientRect().left + parseFloat(getComputedStyle(layer).paddingLeft)) : 0,
    gridRight: grid ? Math.round(grid.getBoundingClientRect().right) : 0,
    usableRight: layer ? Math.round(layer.getBoundingClientRect().right - paddingRight) : 0,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  };
});

/** Desktop breakpoint sweep: widgets on and off at each width, asserting that the widget
 *  stack never covers icons or the monitor card, that the icon grid keeps a usable floor
 *  while cards render, and that widgets-off leaves no reserved band. */
export async function runDesktopSweep({ browser, base, chrome, widths }) {
  for (const [width, height] of widths) {
    for (const widgetsOn of [true, false]) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.addInitScript(([on, shell]) => {
        localStorage.setItem("mso:onboarding:v1", "done");
        localStorage.setItem("sv:shell", JSON.stringify({ desktop: shell, mobile: "ios" }));
        localStorage.setItem("mso:desktop-widgets", JSON.stringify({ on, enabled: ["cpu", "mem", "disk"], sizes: {} }));
      }, [widgetsOn, chrome]);
      await page.goto(base);
      await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
      await delay(700);
      const m = await measureDesktop(page);
      const tag = `${chrome} ${width} widgets:${widgetsOn}`;
      assert.deepEqual(m.hits, [], `${tag} icon/card overlaps ${m.hits.join(",")}`);
      assert.deepEqual(m.iconHits, [], `${tag} shortcut overlaps another icon or the monitor`);
      assert.deepEqual(m.monitorHits, [], `${tag} monitor/card overlaps ${m.monitorHits.join(",")}`);
      assert.equal(m.overflowX, false, `${tag} horizontal overflow`);
      // Shortcuts grow from the leading edge on Windows and the trailing edge on macOS.
      const gap = chrome === "windows" ? m.gridLeft - m.usableLeft : m.usableRight - m.gridRight;
      assert.ok(Math.abs(gap) <= 2, `${tag} leaves a ${gap}px band`);
      if (widgetsOn) {
        assert.ok(m.cards > 0, `${tag} expected widget cards`);
        assert.ok(m.columns >= 3, `${tag} icon grid floor collapsed to ${m.columns} column(s)`);
      }
      if (width === 1440 && widgetsOn) {
        const first = page.locator(".desktop-icon-tile").first();
        await first.press(chrome === "windows" ? "Shift+ArrowRight" : "Shift+ArrowLeft");
        const placed = await first.boundingBox();
        await page.setViewportSize({ width: width - 88, height });
        await page.waitForFunction((right) => document.querySelector(".desktop-icons-grid").getBoundingClientRect().right < right, m.gridRight);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert.deepEqual((await measureDesktop(page)).iconHits, [], `${tag} saved columns collided after resize`);
        await page.setViewportSize({ width, height });
        await page.waitForFunction((x) => document.querySelector(".desktop-icon-tile").getBoundingClientRect().x === x, placed.x);
      }
      console.log(`PASS ${tag} no overlap, ${m.columns} icon columns`);
      await page.close();
    }
  }
}

/** macOS menu bar: which menu groups are visible, whether any of them overlaps the status
 *  cluster, and whether the telemetry readout is still shown. */
export const measureMenubar = (page) => page.evaluate(() => {
  const bar = document.querySelector(".macos-menubar");
  if (!bar) return null;
  const right = bar.querySelector(".menubar-right");
  const rb = right.getBoundingClientRect();
  const groups = [...bar.querySelectorAll(".menubar-left .menu-group")]
    .filter((g) => getComputedStyle(g).visibility !== "hidden")
    .map((g) => g.querySelector(".menu-trigger"))
    .filter((b) => b && b.getBoundingClientRect().width > 0);
  const collisions = groups
    .filter((b) => b.getBoundingClientRect().right - rb.left > 1)
    .map((b) => b.textContent.trim());
  const telemetry = bar.querySelector('[data-status="telemetry"]');
  const cluster = [...right.children].filter((el) => getComputedStyle(el).visibility !== "hidden");
  return {
    menus: groups.map((b) => b.textContent.trim()),
    collisions,
    telemetryVisible: telemetry ? getComputedStyle(telemetry).visibility !== "hidden" : false,
    clusterItems: cluster.length,
    overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth + 1,
  };
});

export async function checkMenubarResize(page, height) {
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
