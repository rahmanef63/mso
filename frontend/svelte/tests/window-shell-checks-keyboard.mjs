// Window shell regressions, part 4: keyboard reorder and blocked storage.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.

import assert from "node:assert/strict";
import {
  ICON_ORDER_STORAGE_KEY,
  WIDGET_STORAGE_KEY,
  parseIconOrder,
  parseWidgetOrder,
  readStorage,
} from "./window-shell-fixtures.mjs";

export async function runKeyboardChecks({ check, openSeededPage }) {
  // 8. Widget keyboard reorder moves twice and keeps focus on the same grip.
  await check("8. widget ArrowDown moves two slots and keeps focus", async () => {
    const page = await openSeededPage({ expectWidgets: true });
    try {
      const before = await page.locator(".widget-card").evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-widget")).filter(Boolean));
      assert.ok(before.length >= 3, `keyboard reorder needs three widgets, saw ${JSON.stringify(before)}`);
      const id = before[0];
      const grip = page.locator(`.widget-card[data-widget="${id}"] .widget-grip`);
      await grip.focus();

      await page.keyboard.press("ArrowUp");
      const firstStatus = (await page.locator(`.widget-card[data-widget="${id}"] .widget-drag-status`).textContent())?.trim();
      assert.equal(
        firstStatus,
        "Already first.",
        `clamped ArrowUp must announce Already first, got ${JSON.stringify(firstStatus)}`,
      );

      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(
        (widgetId) => document.querySelectorAll(".widget-card")[1]?.getAttribute("data-widget") === widgetId,
        id,
        { timeout: 5_000 },
      );
      await page.waitForFunction(
        (widgetId) =>
          document.activeElement?.classList.contains("widget-grip")
          && document.activeElement.closest(".widget-card")?.getAttribute("data-widget") === widgetId,
        id,
        { timeout: 5_000 },
      );

      await page.keyboard.press("ArrowDown");
      await page.waitForFunction(
        (widgetId) => document.querySelectorAll(".widget-card")[2]?.getAttribute("data-widget") === widgetId,
        id,
        { timeout: 5_000 },
      );
      await page.waitForFunction(
        (widgetId) =>
          document.activeElement?.classList.contains("widget-grip")
          && document.activeElement.closest(".widget-card")?.getAttribute("data-widget") === widgetId,
        id,
        { timeout: 5_000 },
      );

      const after = await page.locator(".widget-card").evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-widget")).filter(Boolean));
      assert.equal(after[2], id, `two ArrowDown presses must move ${id} two slots, got ${JSON.stringify(after)}`);
      const persisted = parseWidgetOrder(await readStorage(page, WIDGET_STORAGE_KEY));
      assert.deepEqual(
        persisted,
        after,
        `keyboard moves must persist the rendered order; saved ${JSON.stringify(persisted)} vs `
          + `rendered ${JSON.stringify(after)} (bug: widget keyboard reorder persistence)`,
      );

      await page.keyboard.press("ArrowDown");
      const status = (await page.locator(`.widget-card[data-widget="${id}"] .widget-drag-status`).textContent())?.trim();
      assert.equal(status, "Already last.", `clamped ArrowDown must announce Already last, got ${JSON.stringify(status)}`);
      const afterBoundary = await page.locator(".widget-card").evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-widget")).filter(Boolean));
      assert.deepEqual(afterBoundary, after, "a clamped ArrowDown must not change the order");
    } finally {
      await page.close();
    }
  });

  // 9. Keyboard icon reorder and the blocked-storage announcement.
  await check("9. icon keyboard reorder persists, restores focus and reports a blocked store", async () => {
    const page = await openSeededPage();
    try {
      const first = page.locator(".desktop-icon-tile").first();
      const id = await first.getAttribute("data-app");
      await first.focus();
      await page.keyboard.press("Shift+ArrowRight");
      await page.waitForFunction(
        (app) => document.querySelectorAll(".desktop-icon-tile")[1]?.getAttribute("data-app") === app,
        id,
        { timeout: 5_000 },
      );
      await page.waitForFunction(
        (app) => document.activeElement?.getAttribute("data-app") === app,
        id,
        { timeout: 5_000 },
      );

      const persisted = parseIconOrder(await readStorage(page, ICON_ORDER_STORAGE_KEY));
      assert.equal(persisted?.[1], id, `Shift+ArrowRight must move ${id} one slot later, got ${JSON.stringify(persisted)}`);

      await page.keyboard.press("Shift+ArrowRight");
      await page.waitForFunction(
        (app) => document.querySelectorAll(".desktop-icon-tile")[2]?.getAttribute("data-app") === app,
        id,
        { timeout: 5_000 },
      );
      await page.waitForFunction(
        (app) => document.activeElement?.getAttribute("data-app") === app,
        id,
        { timeout: 5_000 },
      );

      const currentFirst = page.locator(".desktop-icon-tile").first();
      await currentFirst.focus();
      await page.keyboard.press("Shift+ArrowLeft");
      const boundary = (await page.locator('.desktop-icons p[role="status"]').textContent())?.trim();
      assert.equal(
        boundary,
        "Already first.",
        `Shift+ArrowLeft at the first slot must announce Already first, got ${JSON.stringify(boundary)}`,
      );

      await page.evaluate(() => {
        const original = Storage.prototype.setItem;
        Storage.prototype.setItem = function setItem(key, value) {
          if (key === "mso:desktop-icon-order") {
            throw new DOMException("Quota exceeded", "QuotaExceededError");
          }
          return original.call(this, key, value);
        };
      });

      await page.locator(`.desktop-icon-tile[data-app="${id}"]`).focus();
      await page.keyboard.press("Shift+ArrowRight");
      await page.waitForFunction(
        (app) => document.querySelectorAll(".desktop-icon-tile")[3]?.getAttribute("data-app") === app,
        id,
        { timeout: 5_000 },
      );
      const failedWrite = (await page.locator('.desktop-icons p[role="status"]').textContent())?.trim();
      assert.match(
        failedWrite ?? "",
        /Order saved for this session only\./,
        `a blocked icon-order write must announce session-only saving, got ${JSON.stringify(failedWrite)}`,
      );
      const hint = (await page.locator("#desktop-icons-reorder-hint").textContent())?.trim();
      assert.match(
        hint ?? "",
        /The order is saved for this session only\./,
        `the reorder hint must stop claiming the order is saved, got ${JSON.stringify(hint)}`,
      );
    } finally {
      await page.close();
    }
  });

  // 10. A single widget has nothing to reorder, so it shows no grip.
  await check("10. a single widget hides the reorder grip", async () => {
    const page = await openSeededPage({ expectWidgets: true });
    try {
      await page.evaluate(() => {
        localStorage.setItem("mso:desktop-widgets", JSON.stringify({ on: true, enabled: ["cpu"], sizes: {} }));
      });
      await page.reload();
      await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
      await page.locator(".widget-card").first().waitFor({ state: "visible", timeout: 20_000 });
      assert.equal(await page.locator(".widget-card").count(), 1, "fixture must render exactly one widget");
      assert.equal(
        await page.locator(".widget-grip").count(),
        0,
        "a single widget must not show a reorder grip (bug: dead grip)",
      );
    } finally {
      await page.close();
    }
  });
}
