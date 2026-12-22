import assert from "node:assert/strict";
import { test } from "node:test";
import { dragCropRect } from "../src/lib/creative/image-editor-geometry.ts";
import { exportDocumentDataUrl } from "../src/lib/creative/image-editor-export.ts";
import {
  applyCropToDocument, buildAspectCropRect, createImageDocument, type DocTransform,
} from "../src/lib/creative/image-editor-state.ts";

test("opening a very large, narrow or tiny image keeps its aspect ratio", () => {
  const size = (w: number, h: number) => { const d = createImageDocument("a", w, h); return [d.width, d.height]; };
  assert.deepEqual(size(8000, 4000), [4096, 2048]);
  assert.deepEqual(size(200, 20), [200, 20]);
  assert.deepEqual(size(32, 32), [32, 32]);
  assert.deepEqual(size(1600, 900), [1600, 900]);
  assert.deepEqual(buildAspectCropRect(10, 10, "free"), { x: 0, y: 0, width: 10, height: 10 });
  assert.equal(buildAspectCropRect(10, 10, "1:1").width, 10);
});

test("a crop on a rotated or flipped stage keeps the area the person selected", () => {
  const crop = (transform: DocTransform, rect: { x: number; y: number; width: number; height: number }) => {
    const doc = applyCropToDocument({ ...createImageDocument("a", 800, 400), transform }, rect);
    const image = doc.layers[0]!;
    assert.ok(image.kind === "image");
    return [doc.width, doc.height, -image.x, -image.y].map((n) => Math.round(n) + 0);
  };
  // Rotated right: the stage is 400x800 and its top left is the document's bottom left.
  const topLeft = { x: 0, y: 0, width: 100, height: 200 };
  assert.deepEqual(crop({ rotateDeg: 90, flipH: false, flipV: false }, topLeft), [200, 100, 0, 300]);
  assert.deepEqual(crop({ rotateDeg: 0, flipH: true, flipV: false }, topLeft), [100, 200, 700, 0]);
  assert.deepEqual(crop({ rotateDeg: 0, flipH: false, flipV: false }, topLeft), [100, 200, 0, 0]);
});

test("crop corner drags keep the opposite corner fixed and honour a locked ratio", () => {
  const start = { x: 100, y: 100, width: 200, height: 200 };
  for (const ratio of [null, 1]) {
    const nw = dragCropRect(start, "nw", 50, 50, ratio, 800, 800);
    assert.deepEqual(nw, { x: 150, y: 150, width: 150, height: 150 });
    const past = dragCropRect(start, "nw", 900, 900, ratio, 800, 800);
    assert.deepEqual([past.x + past.width, past.y + past.height], [300, 300]);
  }
  assert.deepEqual(dragCropRect(start, "ne", 40, 0, 1, 800, 800), { x: 100, y: 60, width: 240, height: 240 });
  assert.deepEqual(dragCropRect(start, "se", 5000, 5000, 2, 800, 800), { x: 100, y: 100, width: 700, height: 350 });
  assert.deepEqual(dragCropRect(start, "move", -500, 900, 1, 800, 800), { x: 0, y: 600, width: 200, height: 200 });
});

test("JPEG export paints a white backdrop behind a transparent document", () => {
  const fills: string[] = [];
  const ctx = new Proxy({ fillStyle: "" } as Record<string, unknown>, {
    get: (target, key) => key === "fillRect" ? () => fills.push(String(target.fillStyle)) : target[String(key)] ?? (() => undefined),
  });
  const canvas = { width: 0, height: 0, getContext: () => ctx, toDataURL: (mime: string) => `data:${mime};base64,AA==` };
  const holder = globalThis as { document?: unknown };
  const previous = holder.document;
  holder.document = { createElement: () => canvas };
  try {
    const doc = createImageDocument("a", 100, 100);
    exportDocumentDataUrl(doc, new Map(), "png", 90);
    assert.deepEqual(fills, []);
    exportDocumentDataUrl(doc, new Map(), "jpeg", 90);
    assert.deepEqual(fills, ["#ffffff"]);
  } finally { holder.document = previous; }
});
