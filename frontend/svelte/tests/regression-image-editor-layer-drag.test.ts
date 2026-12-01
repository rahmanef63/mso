// Regression harness: the layer stack must be reorderable by dragging a row.
//
// Affordance under test: pick a layer row in the Layers panel, drag it above the row
// above it, release, and that layer moves up one place in the stack. Today the panel only
// offers Up/Down buttons, so dragging a row does nothing.
//
// Lane: creative lane (layer drag lane) must provide `src/lib/creative/layer-drag.ts`
// exporting `resolveLayerDropIndex`, and wire drag start/move/end on
// `ImageEditorLayers.svelte`. This file imports the agreed helper path on purpose so the
// suite is red until it lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HELPER = "../src/lib/creative/layer-drag.ts";
const PROVIDER = "creative lane (layer drag lane)";

async function loadLayerDragHelper() {
  try {
    return await import(HELPER);
  } catch (error) {
    assert.fail(
      `Missing layer drag helper ${HELPER}: ${(error as Error).message}. ` +
        `TODO ${PROVIDER} must export resolveLayerDropIndex from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const layersPanel = readRel("../src/lib/creative/ImageEditorLayers.svelte");

const ROW_PX = 64;

test("dragging a layer row up by one row moves that layer one place up the stack", async () => {
  const { resolveLayerDropIndex } = await loadLayerDragHelper();
  // Rows are rendered top layer first, so "up one row" is index - 1 in display order.
  assert.equal(
    resolveLayerDropIndex({ index: 2, dragPx: -ROW_PX, rowHeightPx: ROW_PX, layerCount: 4 }),
    1,
    "one row of upward travel must move the layer up one place",
  );
  assert.equal(
    resolveLayerDropIndex({ index: 1, dragPx: ROW_PX * 2, rowHeightPx: ROW_PX, layerCount: 4 }),
    3,
    "two rows of downward travel must move the layer down two places",
  );
});

test("a dragged layer cannot leave the stack and small wobbles are ignored", async () => {
  const { resolveLayerDropIndex } = await loadLayerDragHelper();
  assert.equal(
    resolveLayerDropIndex({ index: 0, dragPx: -ROW_PX * 4, rowHeightPx: ROW_PX, layerCount: 4 }),
    0,
    "dragging above the top layer must leave it on top",
  );
  assert.equal(
    resolveLayerDropIndex({ index: 3, dragPx: ROW_PX * 4, rowHeightPx: ROW_PX, layerCount: 4 }),
    3,
    "dragging below the bottom layer must leave it at the bottom",
  );
  assert.equal(
    resolveLayerDropIndex({ index: 2, dragPx: ROW_PX / 5, rowHeightPx: ROW_PX, layerCount: 4 }),
    2,
    "a small wobble must not reorder the stack",
  );
  assert.equal(
    resolveLayerDropIndex({ index: 2, dragPx: Number.NaN, rowHeightPx: ROW_PX, layerCount: 4 }),
    2,
    "a broken drag measurement must not reorder the stack",
  );
});

test("the layer row is a drag surface, not only an Up/Down button pair", () => {
  assert.match(
    layersPanel,
    /resolveLayerDropIndex/,
    "the layer panel must resolve drops through the shared helper",
  );
  assert.match(
    layersPanel,
    /(ondragstart|draggable=|onpointerdown)=\{/,
    "a layer row must start a drag on pointer/drag input",
  );
  assert.match(
    layersPanel,
    /(ondragover|ondrop|onpointerup)=\{/,
    "a layer drag must have a drop/end handler so the new order is committed",
  );
  // The existing keyboard/button reorder path must survive: a drag-only stack would drop
  // the accessible alternative.
  assert.match(
    layersPanel,
    /aria-label="Move \{layer\.name\} up"/,
    "the Up button must remain for keyboard and assistive input",
  );
});
