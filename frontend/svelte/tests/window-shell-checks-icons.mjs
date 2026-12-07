// Window shell regressions, part 3: desktop icon artwork, the last reorder slot and the
// widget drop edge.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.

import assert from "node:assert/strict";
import { dragUntilChanged } from "./window-shell-drag.mjs";
import { ICON_ORDER_STORAGE_KEY, parseIconOrder, readStorage } from "./window-shell-fixtures.mjs";

export async function runIconChecks({ check, openSeededPage }) {
  // 4b. Brand-backed art keeps the plate, rounded corners and shadow.
  await check("4b. brand-backed icon keeps its rounded plate and shadow", async () => {
    const page = await openSeededPage();
    try {
      const brand = page.locator('[data-app="integrations"] .desktop-icon-art');
      await brand.waitFor({ state: "visible", timeout: 10_000 });
      const measured = await brand.evaluate((el) => {
        const img = el.querySelector("img");
        const computed = getComputedStyle(el);
        return {
          kind: el.getAttribute("data-art-kind"),
          radius: computed.borderTopLeftRadius,
          shadow: computed.boxShadow,
          imageTransform: img ? getComputedStyle(img).transform : null,
        };
      });
      assert.equal(
        measured.kind,
        "brand",
        `brand-backed icon art must be kind=brand, got ${measured.kind} (bug: brand icon plate)`,
      );
      assert.ok(
        Number.parseFloat(measured.radius) >= 8,
        `brand-backed icon art must keep a rounded plate, got radius ${measured.radius} `
          + "(bug: brand icon plate)",
      );
      assert.notEqual(
        measured.shadow,
        "none",
        "brand-backed icon art must keep its shadow (bug: brand icon plate)",
      );
      assert.equal(
        measured.imageTransform,
        "none",
        `brand-backed icon must not get the Windows mark scale, got ${measured.imageTransform} `
          + "(bug: brand icon plate)",
      );

      const osArt = page.locator('[data-app="files"] .desktop-icon-art');
      const osMeasured = await osArt.evaluate((el) => {
        const img = el.querySelector("img");
        const computed = getComputedStyle(el);
        return {
          kind: el.getAttribute("data-art-kind"),
          radius: computed.borderTopLeftRadius,
          shadow: computed.boxShadow,
          imageTransform: img ? getComputedStyle(img).transform : null,
        };
      });
      assert.equal(osMeasured.kind, "image", "OS image icon must stay kind=image");
      assert.equal(osMeasured.radius, "0px", "OS image icon must stay flat, not a plate");
      assert.equal(osMeasured.shadow, "none", "OS image icon must stay shadowless");
      assert.equal(osMeasured.imageTransform, "none", "macOS artwork must not be scale-transformed");
    } finally {
      await page.close();
    }
  });

  // 4c. Windows artwork is scaled so the visible glyph fills the same 48px art.
  await check("4c. windows desktop icon glyph is scaled to fill its art", async () => {
    const page = await openSeededPage({ desktop: "windows" });
    try {
      const art = page.locator('[data-app="files"] .desktop-icon-art');
      await art.waitFor({ state: "visible", timeout: 10_000 });
      const measured = await art.evaluate((el) => {
        const img = el.querySelector("img");
        const artRect = el.getBoundingClientRect();
        const imgRect = img?.getBoundingClientRect() ?? null;
        return {
          src: img?.getAttribute("src") ?? null,
          transform: img ? getComputedStyle(img).transform : null,
          artWidth: artRect.width,
          imgWidth: imgRect?.width ?? null,
        };
      });
      assert.match(
        measured.src ?? "",
        /\/app-icons\/windows\/files\.webp$/,
        `Windows shell icon must load the Windows set, got ${measured.src}`,
      );
      assert.notEqual(
        measured.transform,
        "none",
        "Windows desktop icon art needs a glyph scale (bug: shrunken Windows glyph)",
      );
      assert.ok(
        measured.imgWidth !== null && measured.imgWidth > measured.artWidth,
        `scaled Windows art must measure larger than the art box, got img ${measured.imgWidth}px `
          + `vs art ${measured.artWidth}px (bug: shrunken Windows glyph)`,
      );
    } finally {
      await page.close();
    }
  });

  // 7. Dropping the first icon on the last reaches the final slot.
  await check("7. the first desktop icon can reach the last slot", async () => {
    const page = await openSeededPage();
    try {
      const tiles = page.locator(".desktop-icon-tile");
      const source = tiles.first();
      const target = tiles.last();
      const sourceApp = await source.getAttribute("data-app");
      const targetApp = await target.getAttribute("data-app");
      const renderedBefore = await tiles.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute("data-app")).filter(Boolean));
      const persistedBefore = parseIconOrder(await readStorage(page, ICON_ORDER_STORAGE_KEY));
      const beforeOrder = persistedBefore && persistedBefore.length > 0 ? persistedBefore : renderedBefore;

      const afterOrder = await dragUntilChanged(
        page,
        source,
        target,
        async () => parseIconOrder(await readStorage(page, ICON_ORDER_STORAGE_KEY)),
        beforeOrder,
      );

      assert.ok(Array.isArray(afterOrder), "last-slot drag did not persist an icon order");
      assert.equal(
        afterOrder[afterOrder.length - 1],
        sourceApp,
        `dropping the first icon on the last must land it in the final slot; order is `
          + `${JSON.stringify(afterOrder)} (bug: last icon slot unreachable)`,
      );
      assert.equal(
        afterOrder[afterOrder.length - 2],
        targetApp,
        `the last icon must move one slot earlier, so the moved icon takes its original slot; `
          + `order is ${JSON.stringify(afterOrder)} (bug: last icon slot unreachable)`,
      );
      assert.equal(
        await page.locator(".win-frame").count(),
        0,
        "a drop must not open a window (bug: click suppression)",
      );
    } finally {
      await page.close();
    }
  });

  // 5b. The widget drop indicator names the edge the card will land on.
  await check("5b. widget drop indicator shows the insertion edge", async () => {
    const page = await openSeededPage({ expectWidgets: true });
    try {
      assert.ok((await page.locator(".widget-card").count()) >= 3, "drop-edge check needs three widgets");
      await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".widget-card")];
        const data = new DataTransfer();
        cards[0].querySelector(".widget-grip").dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, dataTransfer: data }),
        );
        document.querySelectorAll(".desktop-widget-slot")[cards.length - 1].dispatchEvent(
          new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }),
        );
      });
      await page.waitForFunction(() => {
        const cards = document.querySelectorAll(".widget-card");
        return cards[cards.length - 1]?.getAttribute("data-drop-edge") === "after";
      }, null, { timeout: 5_000 });

      const down = await page.evaluate(() => {
        const cards = [...document.querySelectorAll(".widget-card")];
        const edge = cards[cards.length - 1].getAttribute("data-drop-edge");
        cards[0].querySelector(".widget-grip").dispatchEvent(new DragEvent("dragend", { bubbles: true }));
        const data = new DataTransfer();
        cards[cards.length - 1].querySelector(".widget-grip").dispatchEvent(
          new DragEvent("dragstart", { bubbles: true, dataTransfer: data }),
        );
        document.querySelectorAll(".desktop-widget-slot")[0].dispatchEvent(
          new DragEvent("dragover", { bubbles: true, cancelable: true, dataTransfer: data }),
        );
        return edge;
      });
      await page.waitForFunction(
        () => document.querySelectorAll(".widget-card")[0]?.getAttribute("data-drop-edge") === "before",
        null,
        { timeout: 5_000 },
      );
      await page.evaluate(() => {
        const cards = document.querySelectorAll(".widget-card");
        cards[cards.length - 1]?.querySelector(".widget-grip")?.dispatchEvent(new DragEvent("dragend", { bubbles: true }));
      });
      assert.equal(down, "after", "dragging down must mark the hovered card's lower edge");
    } finally {
      await page.close();
    }
  });
}
