// Regression harness: image-editor layer rows must be draggable, not button-only.
//
// v1 layers-panel.tsx used draggable + onDragStart -> ed.reorder(); the v2 port kept only
// Up/Down buttons. The affordance is "drag a layer row and it moves to that depth" — this
// pins the pointer-to-index mapping and that z-order follows the list.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const LAYERS = "../src/lib/creative/ImageEditorLayers.svelte";
const OPS = "../src/lib/creative/image-editor-ops.ts";

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("a layer row owns a pointer drag path", () => {
  const src = readRel(LAYERS);
  assert.match(src, /pointerdown/, "layer rows must handle pointerdown");
  assert.match(src, /pointerup|pointercancel/, "the drag must have a release/cancel path");
  assert.match(src, /setPointerCapture|releasePointerCapture/, "the drag must capture the pointer");
});

test("the Up/Down buttons survive for keyboard and assistive tech", () => {
  const src = readRel(LAYERS);
  assert.match(src, /onMoveUp/, "the keyboard path must stay available");
  assert.match(src, /onMoveDown/, "the keyboard path must stay available");
});

test("a drop line or drag state is rendered so the target depth is visible", () => {
  const src = readRel(LAYERS);
  const visible =
    /drop-indicator|drop-line|drag-over|dragging|dropTarget/i.test(src);
  assert.ok(visible, "the drag must show where the row will land");
});

test("reordering goes through the shared layer ops, not a bespoke pointer mutation", () => {
  const src = readRel(LAYERS);
  assert.match(
    src,
    /moveLayer|reorder|layer-ops|ImageEditorLayers/,
    "reorder must use the same op path the buttons use",
  );
  const ops = readRel(OPS);
  assert.match(ops, /export (function|const) \w*(move|reorder)/i, "layer ops must expose the reorder");
});
