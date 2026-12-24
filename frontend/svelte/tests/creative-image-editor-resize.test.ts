import { test } from "node:test";
import assert from "node:assert/strict";
import { stagePointToDocPoint } from "../src/lib/creative/image-editor-geometry.ts";
import { cornerPoint, docPointToStagePoint, isBackdrop, layerBounds, placedImage, resizeLayer } from "../src/lib/creative/image-editor-resize.ts";
import { createBlankDocument, createImageDocument, hitTestLayer, type ShapeLayer, type TextLayer } from "../src/lib/creative/image-editor-state.ts";

const shape = (width: number, height: number): ShapeLayer => ({
  id: "s", name: "S", kind: "shape", visible: true, opacity: 1, shapeKind: "arrow", x: 100, y: 100, width, height,
  strokeColor: "red", fillColor: "red", filled: false, strokeWidth: 2,
});

test("every corner drag keeps the opposite corner where it was", () => {
  const layer = shape(80, 40);
  for (const [corner, other] of [["nw", "se"], ["ne", "sw"], ["sw", "ne"], ["se", "nw"]] as const) {
    for (const keep of [true, false]) {
      const before = cornerPoint(layerBounds(layer)!, other);
      const next = resizeLayer(layer, corner, { x: corner.endsWith("w") ? 60 : 230, y: corner.startsWith("n") ? 90 : 190 }, keep);
      assert.deepEqual(cornerPoint(layerBounds(next)!, other), before, `${corner} ${keep}`);
      if (keep) assert.ok(Math.abs(next.width / next.height - 2) < 1e-9);
    }
  }
});

test("an arrow keeps its direction, and a corner pulled past the other stops at the smallest size", () => {
  const left = resizeLayer(shape(-80, 40), "se", { x: 140, y: 180 }, false);
  assert.deepEqual([left.x, left.width, left.y, left.height], [140, -120, 100, 80]);
  const small = resizeLayer(shape(80, 40), "se", { x: -500, y: -500 }, false);
  assert.deepEqual([small.x, small.y, small.width, small.height], [100, 100, 8, 8]);
  const flat = resizeLayer(shape(80, 0), "se", { x: 200, y: 100 }, true);
  assert.ok(Number.isFinite(flat.width) && Number.isFinite(flat.height));
});

test("text resizes through its font size", () => {
  const text: TextLayer = { id: "t", name: "T", kind: "text", visible: true, opacity: 1, text: "Hello there", x: 10, y: 10, fontSize: 40, fontWeight: "700", color: "red" };
  const box = layerBounds(text)!;
  const next = resizeLayer(text, "se", { x: 10 + box.width * 2, y: 10 + box.height * 2 }, false);
  assert.deepEqual([next.fontSize, next.x, next.y], [80, 10, 10]);
});

test("stage and document points convert back and forth under rotation and flips", () => {
  for (const rotateDeg of [0, 90, 180, 270]) for (const flipH of [false, true]) for (const flipV of [false, true]) {
    const transform = { rotateDeg, flipH, flipV };
    const back = stagePointToDocPoint(docPointToStagePoint({ x: 30, y: 70 }, 400, 200, transform), 400, 200, transform);
    assert.ok(Math.abs(back.x - 30) < 1e-6 && Math.abs(back.y - 70) < 1e-6, JSON.stringify(transform));
  }
});

test("the opened photo stays put while an added picture can be picked up", () => {
  const doc = createImageDocument("a", 1000, 500);
  assert.equal(isBackdrop(doc, doc.layers[0]!), true);
  assert.equal(hitTestLayer(doc, { x: 500, y: 250 }), null);
  const added = placedImage(doc, "p", "b", "B", 2000, 2000);
  assert.deepEqual([added.width, added.height, added.x, added.y], [400, 400, 300, 50]);
  const next = { ...doc, layers: [...doc.layers, added] };
  assert.equal(hitTestLayer(next, { x: 500, y: 250 })?.id, "p");
  assert.equal(hitTestLayer(createBlankDocument(100, 100), { x: 5, y: 5 }), null);
});
