import { test } from "node:test";
import assert from "node:assert/strict";
import { fitCamera, revealCamera, scaleCamera, wheelCamera } from "../src/lib/graph-camera.ts";
import { computeBounds } from "../src/lib/memory-graph/memory-graph-layout.ts";
import { layoutUnits } from "../src/lib/organization/org-layout.ts";
import { chart, unit } from "./memory-org-agents-refactor-fixtures.ts";

const camera = { x: -10, y: 20, zoom: 0.5 };
const anchor = { x: 90, y: 80 };
const wheel = { ctrlKey: false, shiftKey: false, metaKey: false, deltaX: 0, deltaY: 0, deltaMode: 0 };

test("a wheel pans both axes, accepts line and page deltas and leaves zero input alone", () => {
  assert.deepEqual(wheelCamera(camera, anchor, wheel, 300), camera);
  assert.deepEqual(wheelCamera(camera, anchor, { ...wheel, deltaX: -5, deltaY: 2 }, 300), { x: -5, y: 18, zoom: 0.5 });
  assert.equal(wheelCamera(camera, anchor, { ...wheel, deltaY: 2, deltaMode: 1, shiftKey: true }, 300).x, -42);
  assert.equal(wheelCamera(camera, anchor, { ...wheel, deltaY: -1, deltaMode: 2 }, 300).y, 320);
});

test("pinch zoom preserves the graph point beneath the pointer even at the zoom limit", () => {
  for (const next of [
    wheelCamera(camera, anchor, { ...wheel, ctrlKey: true, deltaY: -45 }, 300),
    scaleCamera(camera, anchor, 100),
  ]) {
    assert.ok(next.zoom > camera.zoom && next.zoom <= 3);
    for (const axis of ["x", "y"] as const) {
      const world = (anchor[axis] - camera[axis]) / camera.zoom;
      assert.ok(Math.abs(next[axis] + world * next.zoom - anchor[axis]) < 1e-8);
    }
  }
});

test("fit centers the visible content and keeps a wide graph inside a phone", () => {
  const bounds = computeBounds(new Map([["left", { x: -1400, y: 100 }], ["right", { x: 1200, y: 100 }]]));
  const view = fitCamera(bounds, 320, 200);
  assert.equal(view.x - 100 * view.zoom, 160);
  assert.ok(Math.abs(view.y + 100 * view.zoom - 100) < 1e-8);
  assert.ok(1200 * view.zoom + view.x < 320);
  assert.ok(view.x - 1400 * view.zoom > 0);
});

test("keyboard focus pans a clipped graph item into view without changing zoom", () => {
  const rect = (left: number, top: number, right: number, bottom: number) =>
    ({ left, top, right, bottom } as DOMRectReadOnly);
  const viewport = rect(15, 65, 315, 265);
  assert.deepEqual(revealCamera(camera, viewport, rect(40, 80, 160, 120)), camera);
  assert.deepEqual(revealCamera(camera, viewport, rect(400, 40, 480, 80)), { x: -183, y: 53, zoom: 0.5 });
});

test("a wrapped organization level reserves its full height before laying out the next level", () => {
  const children = Array.from({ length: 8 }, (_, index) => unit(String(index), "root"));
  const units = [unit("root"), ...children, unit("last", "0")];
  const nodes = layoutUnits({ ...chart, units }, { maxColumns: 3 });
  assert.ok(nodes.find(n => n.item.id === "last")!.y > Math.max(...nodes.filter(n => n.depth === 1).map(n => n.y)));
});
