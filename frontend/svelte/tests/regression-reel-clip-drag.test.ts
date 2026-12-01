// Regression harness: a timeline clip must be movable by dragging it, not only by
// clicking the tiny "<" / ">" buttons.
//
// Affordance under test: press a clip block, drag it a clip-width to the right, release,
// and it lands one slot later. Today the reel timeline only exposes reorder buttons, so a
// pointer drag does nothing at all.
//
// Lane: creative lane (clip drag lane) must provide `src/lib/creative/clip-drag.ts`
// exporting `resolveClipDropIndex`, and wire drag start/move/end on `ReelTimeline.svelte`.
// This file imports the agreed helper path on purpose so the suite is red until it lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HELPER = "../src/lib/creative/clip-drag.ts";
const PROVIDER = "creative lane (clip drag lane)";

async function loadClipDragHelper() {
  try {
    return await import(HELPER);
  } catch (error) {
    assert.fail(
      `Missing clip drag helper ${HELPER}: ${(error as Error).message}. ` +
        `TODO ${PROVIDER} must export resolveClipDropIndex from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const timeline = readRel("../src/lib/creative/ReelTimeline.svelte");

const CLIP_PX = 160;

test("dragging a clip a full clip-width to the right moves it one slot later", async () => {
  const { resolveClipDropIndex } = await loadClipDragHelper();
  assert.equal(
    resolveClipDropIndex({ index: 0, dragPx: CLIP_PX, clipWidthPx: CLIP_PX, clipCount: 4 }),
    1,
    "one clip-width of travel must cross one slot boundary",
  );
  assert.equal(
    resolveClipDropIndex({ index: 1, dragPx: CLIP_PX * 2, clipWidthPx: CLIP_PX, clipCount: 4 }),
    3,
    "two clip-widths of travel must cross two slot boundaries",
  );
});

test("a clip cannot be dragged past the ends of the timeline", async () => {
  const { resolveClipDropIndex } = await loadClipDragHelper();
  assert.equal(
    resolveClipDropIndex({ index: 0, dragPx: -CLIP_PX * 3, clipWidthPx: CLIP_PX, clipCount: 4 }),
    0,
    "dragging before the first clip must leave it in place",
  );
  assert.equal(
    resolveClipDropIndex({ index: 3, dragPx: CLIP_PX * 5, clipWidthPx: CLIP_PX, clipCount: 4 }),
    3,
    "dragging past the last clip must leave it in place",
  );
  // A drag shorter than half a slot is a wobble, not a move.
  assert.equal(
    resolveClipDropIndex({ index: 1, dragPx: CLIP_PX / 4, clipWidthPx: CLIP_PX, clipCount: 4 }),
    1,
    "a small wobble must not reorder the clip",
  );
});

test("degenerate drag geometry leaves the clip where it is", async () => {
  const { resolveClipDropIndex } = await loadClipDragHelper();
  for (const input of [
    { index: 1, dragPx: Number.NaN, clipWidthPx: CLIP_PX, clipCount: 4 },
    { index: 1, dragPx: CLIP_PX, clipWidthPx: 0, clipCount: 4 },
    { index: 99, dragPx: CLIP_PX, clipWidthPx: CLIP_PX, clipCount: 4 },
  ]) {
    assert.equal(resolveClipDropIndex(input), input.index < 4 ? input.index : 99);
  }
});

test("the reel timeline clip block is a drag surface", () => {
  assert.match(
    timeline,
    /resolveClipDropIndex/,
    "the timeline must resolve drops through the shared helper instead of inline math",
  );
  // Either HTML5 drag or pointer events count; what must not happen is a clip that only
  // responds to the arrow buttons.
  assert.match(
    timeline,
    /(ondragstart|draggable=|onpointerdown)=\{/,
    "a clip block must start a drag on pointer/drag input",
  );
  assert.match(
    timeline,
    /(ondragover|ondrop|onpointerup)=\{/,
    "a clip drag must have a drop/end handler so the new order is committed",
  );
});
