import { test } from "node:test";
import assert from "node:assert/strict";
import {
  dragDropDestination,
  dropInsertIndex,
  layerDropClass,
  moveLayerToDisplayIndex,
  reorderDocumentLayers,
} from "../src/lib/creative/image-editor-ops.ts";
import { createBlankDocument, createImageDocument } from "../src/lib/creative/image-editor-state.ts";
import type { EditorLayer } from "../src/lib/creative/image-editor-types.ts";

function ids(layers: readonly EditorLayer[]): string[] {
  return layers.map((layer) => layer.id);
}

test("dropInsertIndex maps a pointer into an insertion slot between rows", () => {
  const midpoints = [20, 60, 100];
  assert.equal(dropInsertIndex(midpoints, 0), 0);
  assert.equal(dropInsertIndex(midpoints, 20), 1);
  assert.equal(dropInsertIndex(midpoints, 59.9), 1);
  assert.equal(dropInsertIndex(midpoints, 60), 2);
  assert.equal(dropInsertIndex(midpoints, 500), 3);
  assert.equal(dropInsertIndex([], 42), 0);
});

test("dragDropDestination drops the shifted slot for a downward drag", () => {
  assert.equal(dragDropDestination(0, 0), 0);
  assert.equal(dragDropDestination(0, 3), 2);
  assert.equal(dragDropDestination(2, 0), 0);
  assert.equal(dragDropDestination(2, 2), 2);
  assert.equal(dragDropDestination(2, 1), 1);
});

test("moveLayerToDisplayIndex moves a topmost row down and keeps document z-order", () => {
  const doc = createImageDocument("blob:base", 200, 100);
  const base = ids(doc.layers);
  // Display order is reversed: [drawing, image].
  const afterDragDown = moveLayerToDisplayIndex(doc.layers, 0, 1);
  assert.deepEqual(ids(afterDragDown), [base[1]!, base[0]!]);
  // The last document layer paints on top, so the dragged row now paints underneath.
  assert.equal(afterDragDown.at(-1)?.id, base[0]);
});

test("moveLayerToDisplayIndex is a no-op for same slot, out of range and non-finite input", () => {
  const doc = createBlankDocument(64, 64);
  const layers = doc.layers;
  assert.deepEqual(ids(moveLayerToDisplayIndex(layers, 0, 0)), ids(layers));
  assert.deepEqual(ids(moveLayerToDisplayIndex(layers, -1, 0)), ids(layers));
  assert.deepEqual(ids(moveLayerToDisplayIndex(layers, 0, 9)), ids(layers));
  assert.deepEqual(ids(moveLayerToDisplayIndex(layers, Number.NaN, 0)), ids(layers));
  assert.equal(moveLayerToDisplayIndex(layers, 0, 0)[0], layers[0]);
});

test("moveLayerToDisplayIndex clamps an overshooting target into the list", () => {
  const three: EditorLayer[] = [
    { id: "a", name: "A", kind: "drawing", visible: true, opacity: 1, strokes: [] },
    { id: "b", name: "B", kind: "drawing", visible: true, opacity: 1, strokes: [] },
    { id: "c", name: "C", kind: "drawing", visible: true, opacity: 1, strokes: [] },
  ];
  // Display order is [c, b, a]; dragging c to display 0 is a no-op, to display 2 puts it last.
  assert.deepEqual(ids(moveLayerToDisplayIndex(three, 0, 0)), ["a", "b", "c"]);
  assert.deepEqual(ids(moveLayerToDisplayIndex(three, 0, 2)), ["c", "a", "b"]);
  assert.deepEqual(ids(moveLayerToDisplayIndex(three, 0, 99)), ["c", "a", "b"]);
});

test("layerDropClass picks exactly one row class for the dragged row and the drop line", () => {
  const rows = 3;
  assert.equal(layerDropClass(null, 0, rows), "");
  assert.equal(layerDropClass({ from: 2, insert: 0 }, 2, rows), "dragging");
  assert.equal(layerDropClass({ from: 2, insert: 0 }, 0, rows), "drop-before");
  assert.equal(layerDropClass({ from: 2, insert: 0 }, 1, rows), "");
  assert.equal(layerDropClass({ from: 0, insert: 3 }, 2, rows), "drop-after");
  assert.equal(layerDropClass({ from: 0, insert: 3 }, 1, rows), "");
});

test("reorderDocumentLayers keeps the document identity when the drop changes nothing", () => {
  const doc = createImageDocument("blob:base", 200, 100);
  assert.equal(reorderDocumentLayers(doc, 0, 0), doc);
  assert.equal(reorderDocumentLayers(doc, -1, 5), doc);
  const moved = reorderDocumentLayers(doc, 0, 1);
  assert.notEqual(moved, doc);
  assert.deepEqual(ids(moved.layers), [ids(doc.layers)[1]!, ids(doc.layers)[0]!]);
  assert.equal(moved.width, doc.width);
});

