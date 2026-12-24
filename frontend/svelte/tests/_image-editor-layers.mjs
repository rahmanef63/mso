import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

/** Adds the open path as a layer, then moves and resizes it. */
export async function checkPlacedLayer(page, shotDir) {
  // A second picture lands on top, moves with a drag and resizes from a corner, one undo step each.
  await page.getByRole("button", { name: "Add as layer" }).click();
  const frame = page.locator("[data-layer-frame]");
  await frame.waitFor();
  const grip = await page.locator(".grip").first().boundingBox();
  assert.ok(Math.abs(grip.width - grip.height) < 1 && grip.width < 20, `corner grips are small squares, saw ${JSON.stringify(grip)}`);
  const placed = await frame.boundingBox();
  const drag = async (from, dx, dy) => {
    await page.mouse.move(from.x, from.y); await page.mouse.down();
    await page.mouse.move(from.x + dx, from.y + dy, { steps: 6 }); await page.mouse.up(); await delay(80);
  };
  await drag({ x: placed.x + placed.width / 2, y: placed.y + placed.height / 2 }, 20, 10);
  const movedTo = await frame.boundingBox();
  assert.ok(Math.abs(movedTo.x - placed.x - 20) < 2 && Math.abs(movedTo.width - placed.width) < 1, "a drag moves the added picture");
  await drag({ x: movedTo.x + movedTo.width, y: movedTo.y + movedTo.height }, -movedTo.width / 2, -movedTo.height / 2);
  const halved = await frame.boundingBox();
  assert.ok(Math.abs(halved.width - movedTo.width / 2) < 3, `corner drag halves the width: ${movedTo.width} to ${halved.width}`);
  assert.ok(Math.abs(halved.width / halved.height - movedTo.width / movedTo.height) < 0.02 && Math.abs(halved.x - movedTo.x) < 1, "ratio and far corner hold");
  await page.locator(".grip[data-corner='se']").focus();
  await page.keyboard.press("ArrowRight"); await delay(80);
  assert.ok((await frame.boundingBox()).width > halved.width, "arrow keys resize too");
  await page.getByRole("button", { name: "Undo" }).click(); await page.getByRole("button", { name: "Undo" }).click(); await delay(80);
  assert.ok(Math.abs((await frame.boundingBox()).width - movedTo.width) < 1, "undo takes back one resize at a time");
  await page.keyboard.press("c");
  const crop = await page.locator(".crop-box .handle").first().boundingBox();
  assert.ok(Math.abs(crop.width - crop.height) < 1 && crop.width < 20, `crop grips are small squares, saw ${JSON.stringify(crop)}`);
  await page.keyboard.press("v");
  if (process.env.MSO_SCREENSHOT_DIR) await page.screenshot({ path: `${shotDir}/image-editor-resize.png` });
}
