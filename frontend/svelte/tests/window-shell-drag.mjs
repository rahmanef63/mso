// Drag gestures shared by the widget and desktop icon reorder checks.
//
// The primary path drives a real Playwright drag, which also enables Chromium's native drag
// interception, so it covers pointer-handler and HTML5 drop code. The explicit pointer path
// is the fallback for pointer-only implementations.

import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function dragOnce(page, source, target) {
  await source.scrollIntoViewIfNeeded();
  await target.scrollIntoViewIfNeeded();
  await source.dragTo(target, { force: true });
}

export async function pointerDrag(page, source, target) {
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
export async function dragUntilChanged(page, source, target, readOrder, beforeOrder) {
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

export async function widgetDragHandle(card) {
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
