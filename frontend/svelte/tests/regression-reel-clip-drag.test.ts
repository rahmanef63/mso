// Regression harness: reel timeline clips must be draggable, not button-only.
//
// v1 reordered clips by dragging clip blocks; the v2 port kept only `<` / `>` buttons.
// The affordance is "drag a clip and it lands in the gap you dropped it on" — this pins
// the pointer-to-index mapping, not the pointer plumbing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HELPER = "../src/lib/creative/reel-reorder.ts";
const PROVIDER = "creative lane (R3 reel clip drag)";

async function loadReorderHelper() {
  try {
    return await import(HELPER);
  } catch (error) {
    assert.fail(
      `Missing reorder helper ${HELPER}: ${(error as Error).message}. ` +
        `TODO ${PROVIDER} must export dropIndexFromPointer from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

// Four 100px slots in list order.
const slots = [
  { index: 0, leftPx: 0, widthPx: 100 },
  { index: 1, leftPx: 100, widthPx: 100 },
  { index: 2, leftPx: 200, widthPx: 100 },
  { index: 3, leftPx: 300, widthPx: 100 },
];

test("dropping a clip past the last slot moves it to the end", async () => {
  const { dropIndexFromPointer } = await loadReorderHelper();
  const drop = dropIndexFromPointer({ pointerXPx: 390, sourceIndex: 0, slots });
  assert.ok(drop, "a drop past the last slot must resolve");
  assert.equal(drop.targetIndex, 3, `expected the last index, got ${drop.targetIndex}`);
});

test("dropping a clip on the second slot moves it to index 1", async () => {
  const { dropIndexFromPointer } = await loadReorderHelper();
  const drop = dropIndexFromPointer({ pointerXPx: 150, sourceIndex: 0, slots });
  assert.ok(drop, "a drop inside the lane must resolve");
  assert.equal(drop.targetIndex, 1, `expected index 1, got ${drop.targetIndex}`);
});

test("the target index accounts for the dragged clip being removed", async () => {
  const { dropIndexFromPointer } = await loadReorderHelper();
  // dragging the LAST clip to the far left must land at 0, not 1
  const drop = dropIndexFromPointer({ pointerXPx: 5, sourceIndex: 3, slots });
  assert.ok(drop, "a drop at the lane start must resolve");
  assert.equal(drop.targetIndex, 0, `expected index 0 after removal, got ${drop.targetIndex}`);
});

test("the drop reports the gap left edge so an indicator can be drawn", async () => {
  const { dropIndexFromPointer } = await loadReorderHelper();
  const drop = dropIndexFromPointer({ pointerXPx: 150, sourceIndex: 0, slots });
  assert.ok(drop, "a resolved drop must carry geometry");
  assert.equal(typeof drop.gapLeftPx, "number", "gapLeftPx must be a number");
  assert.ok(drop.gapLeftPx >= 0 && drop.gapLeftPx <= 400, "gap must sit inside the lane");
});

test("degenerate geometry resolves to null instead of guessing", async () => {
  const { dropIndexFromPointer } = await loadReorderHelper();
  assert.equal(
    dropIndexFromPointer({ pointerXPx: 5, sourceIndex: 0, slots: [] }),
    null, "no slots must not invent a destination",
  );
  assert.equal(
    dropIndexFromPointer({ pointerXPx: Number.NaN, sourceIndex: 0, slots }),
    null, "a non-finite pointer must not invent a destination",
  );
});

test("the timeline wires pointer drag on clips and keeps the buttons", () => {
  const timeline = readRel("../src/lib/creative/ReelTimeline.svelte");
  assert.match(timeline, /pointerdown/, "clips must handle pointerdown");
  assert.match(timeline, /pointerup|pointercancel/, "the drag must have a release/cancel path");
  assert.match(timeline, /onReorderClip/, "the keyboard/AT button path must survive");
});
