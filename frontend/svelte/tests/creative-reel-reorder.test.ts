import { test } from "node:test";
import assert from "node:assert/strict";

import { moveItem } from "../src/lib/creative/creative-state.ts";
import { dropIndexFromPointer } from "../src/lib/creative/reel-reorder.ts";

// Three 100px-wide adjacent clips, so each clip centre sits at 50/150/250.
const slots = [
  { index: 0, leftPx: 0, widthPx: 100 },
  { index: 1, leftPx: 100, widthPx: 100 },
  { index: 2, leftPx: 200, widthPx: 100 },
];

test("dropIndexFromPointer picks the nearest gap on both sides of each centre", () => {
  // Left of every centre: gap 0.
  assert.equal(dropIndexFromPointer({ pointerXPx: 0, sourceIndex: 0, slots })?.gap, 0);
  // Past clip 0's centre but not clip 1's: gap 1.
  assert.equal(dropIndexFromPointer({ pointerXPx: 60, sourceIndex: 0, slots })?.gap, 1);
  assert.equal(dropIndexFromPointer({ pointerXPx: 140, sourceIndex: 0, slots })?.gap, 1);
  // Past clip 1's centre: gap 2.
  assert.equal(dropIndexFromPointer({ pointerXPx: 170, sourceIndex: 0, slots })?.gap, 2);
  // Past the last centre: gap 3, i.e. after the final clip.
  assert.equal(dropIndexFromPointer({ pointerXPx: 400, sourceIndex: 0, slots })?.gap, 3);
});

test("dropIndexFromPointer shifts the gap back after removing the dragged clip", () => {
  // Dragging clip 0 to the far right ends at the last index, not past it.
  assert.deepEqual(dropIndexFromPointer({ pointerXPx: 400, sourceIndex: 0, slots }), {
    gap: 3,
    targetIndex: 2,
    gapLeftPx: 300,
  });
  // Dragging clip 2 far left lands on index 0.
  assert.deepEqual(dropIndexFromPointer({ pointerXPx: 0, sourceIndex: 2, slots }), {
    gap: 0,
    targetIndex: 0,
    gapLeftPx: 0,
  });
  // No movement: dragging clip 1 over its own centre keeps index 1.
  assert.equal(dropIndexFromPointer({ pointerXPx: 150, sourceIndex: 1, slots })?.targetIndex, 1);
  // Gap 1 while dragging clip 1 is still index 1 (own slot, no reorder).
  assert.equal(dropIndexFromPointer({ pointerXPx: 140, sourceIndex: 1, slots })?.targetIndex, 1);
});

test("dropIndexFromPointer clamps to the lane and rejects degenerate input", () => {
  // Pointer past the right lane edge clamps to the lane, not to a phantom gap.
  const clamped = dropIndexFromPointer({
    pointerXPx: 5000,
    sourceIndex: 0,
    slots,
    laneLeftPx: 0,
    laneRightPx: 300,
  });
  assert.deepEqual(clamped, { gap: 3, targetIndex: 2, gapLeftPx: 300 });
  // Pointer left of the lane clamps to the lane start.
  assert.equal(
    dropIndexFromPointer({ pointerXPx: -500, sourceIndex: 2, slots, laneLeftPx: 0, laneRightPx: 300 })?.gap,
    0,
  );
  assert.equal(dropIndexFromPointer({ pointerXPx: 10, sourceIndex: 0, slots: [] }), null);
  assert.equal(dropIndexFromPointer({ pointerXPx: 10, sourceIndex: 9, slots }), null);
  assert.equal(dropIndexFromPointer({ pointerXPx: Number.NaN, sourceIndex: 0, slots }), null);
  // Zero-width slots still resolve instead of dividing by zero.
  assert.equal(
    dropIndexFromPointer({
      pointerXPx: 10,
      sourceIndex: 0,
      slots: [
        { index: 0, leftPx: 0, widthPx: 0 },
        { index: 1, leftPx: 0, widthPx: 0 },
      ],
    })?.gap,
    2,
  );
});

test("dropIndexFromPointer target feeds moveItem as a real reorder", () => {
  const clips = ["a", "b", "c"];
  const drop = dropIndexFromPointer({ pointerXPx: 400, sourceIndex: 0, slots });
  assert.ok(drop);
  assert.deepEqual(moveItem(clips, 0, drop.targetIndex - 0), ["b", "c", "a"]);
  const back = dropIndexFromPointer({ pointerXPx: 0, sourceIndex: 2, slots });
  assert.ok(back);
  assert.deepEqual(moveItem(clips, 2, back.targetIndex - 2), ["c", "a", "b"]);
  // Dropping a clip on its own index is a no-op through the same path.
  const stay = dropIndexFromPointer({ pointerXPx: 150, sourceIndex: 1, slots });
  assert.ok(stay);
  assert.deepEqual(moveItem(clips, 1, stay.targetIndex - 1), ["a", "b", "c"]);
});
