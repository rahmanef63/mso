// Window shell regressions, part 3: desktop icon artwork, placing onto the last icon, and the
// widget drop edge.
//
// Each check owns its own page, so one broken behaviour does not hide the next one.

import assert from "node:assert/strict";
import { iconCellOrigin, pointerDrag } from "./window-shell-drag.mjs";
import { ICON_POS_STORAGE_KEY, parseIconPositions, readStorage } from "./window-shell-fixtures.mjs";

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

  // 7. Dropping the first icon on the last moves it to that spot and does not open a window.
  await check("7. the first desktop icon can reach the last icon", async () => {
    const page = await openSeededPage();
    try {
      const tiles = page.locator(".desktop-icon-tile");
      const source = tiles.first();
      const target = tiles.last();
      const sourceApp = await source.getAttribute("data-app");
      const targetApp = await target.getAttribute("data-app");
      const targetSpot = await iconCellOrigin(target);
      const before = await iconCellOrigin(source);
      assert.notDeepEqual(before, targetSpot, "the first and last icons must start in different spots");
      await pointerDrag(page, source, target);
      const saved = parseIconPositions(await readStorage(page, ICON_POS_STORAGE_KEY));
      assert.deepEqual(await iconCellOrigin(page.locator(`.desktop-icon-tile[data-app="${targetApp}"]`)), before);
      const spot = saved?.[sourceApp];
      assert.ok(spot, `last-spot drag did not persist a place for ${sourceApp}`);
      const after = await iconCellOrigin(page.locator(`.desktop-icon-tile[data-app="${sourceApp}"]`));
      assert.deepEqual(
        after,
        targetSpot,
        `dropping the first icon on the last must land on that spot; got ${JSON.stringify(after)} `
          + `vs ${JSON.stringify(targetSpot)}`,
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
