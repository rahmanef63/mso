// Window shell regressions, part 2: desktop icon art and drag reorder persistence.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.

import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { dragUntilChanged, iconCellOrigin, pointerDrag, widgetDragHandle } from "./window-shell-drag.mjs";
import {
  ICON_POS_STORAGE_KEY,
  WIDGET_STORAGE_KEY,
  isTransparent,
  parseIconPositions,
  parseWidgetOrder,
  readStorage,
} from "./window-shell-fixtures.mjs";

export async function runDragChecks({ check, openSeededPage }) {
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

      const renderedImmediate = await page.locator(".widget-card").evaluateAll((cards) =>
        cards.map((card) => card.getAttribute("data-widget")).filter(Boolean));
      assert.deepEqual(
        renderedImmediate,
        afterOrder,
        `widget cards must reorder immediately after the drop, before any reload; rendered `
          + `${JSON.stringify(renderedImmediate)} vs saved ${JSON.stringify(afterOrder)} `
          + "(bug: widget reorder only applies after reload)",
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

  // 6. A desktop icon keeps the spot the pointer released, including after reload.
  await check("6. desktop icon place persists across reload", async () => {
    const page = await openSeededPage();
    try {
      const tiles = page.locator(".desktop-icon-tile");
      const count = await tiles.count();
      assert.ok(count >= 2, `icon place needs at least two tiles, saw ${count}`);
      const source = tiles.first();
      const app = await source.getAttribute("data-app");
      const before = await iconCellOrigin(source);
      await pointerDrag(page, source, tiles.nth(Math.min(2, count - 1)));
      await delay(400);
      const saved = parseIconPositions(await readStorage(page, ICON_POS_STORAGE_KEY));
      const spot = saved?.[app];
      assert.ok(
        spot && Number.isFinite(spot.x) && Number.isFinite(spot.y),
        `icon drag did not persist mso:desktop-icon-pos for ${app}, got ${JSON.stringify(saved)}`,
      );
      const moved = page.locator(`.desktop-icon-tile[data-app="${app}"]`);
      const after = await iconCellOrigin(moved);
      assert.notDeepEqual(after, before, "icon drag did not move the tile");
      assert.equal(after.left, `${spot.x}px`, "the tile must sit on the saved x");
      assert.equal(after.top, `${spot.y}px`, "the tile must sit on the saved y");
      assert.equal(await page.locator(".win-frame").count(), 0, "a drop must not open a window");

      await page.reload();
      await page.locator(".workspace").waitFor({ state: "visible", timeout: 20_000 });
      await page.locator(`.desktop-icon-tile[data-app="${app}"]`).waitFor({ state: "visible", timeout: 20_000 });
      const reloaded = await iconCellOrigin(page.locator(`.desktop-icon-tile[data-app="${app}"]`));
      assert.deepEqual(reloaded, after, `place must survive reload, got ${JSON.stringify(reloaded)}`);
    } finally {
      await page.close();
    }
  });
}
