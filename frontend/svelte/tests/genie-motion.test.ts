import assert from "node:assert/strict";
import test from "node:test";
import { changedWindow, genieFrames } from "../src/lib/shell/genie-motion.ts";
import { createWindowStore } from "../src/lib/shell/window-store.ts";

test("only one visibility change starts a dock animation", () => {
  const store = createWindowStore();
  const initial = store.getState();
  const a = store.openWindow("files", "Files");
  const b = store.openWindow("settings", "Settings");
  const opened = store.getState();
  assert.equal(changedWindow(initial, opened), undefined);
  store.minimizeWindow(a);
  const single = store.getState();
  assert.equal(changedWindow(opened, single)?.id, a);
  store.minimizeWindow(b);
  assert.equal(changedWindow(opened, store.getState()), undefined);
  store.restoreWindow(a);
  assert.equal(changedWindow(single, opened)?.minimized, false);
  store.closeWindow(b);
  assert.equal(changedWindow(opened, store.getState()), undefined);
});

const frame = { left: 120, top: 48, width: 900, height: 530 };
for (const edge of ["bottom", "left", "right"] as const) {
  test(`genie meets the measured ${edge} icon, including an off-axis landing`, () => {
    const box = { left: edge === "left" ? 0 : 1220, top: 706, width: 44, height: 44 };
    const steps = genieFrames(frame, { edge, box });
    const last = steps.at(-1)!;
    assert.equal(steps[0].opacity, 1);
    assert.equal(last.opacity, 0);
    for (const step of steps) {
      assert.doesNotMatch(String(step.transform), /NaN|Infinity/);
      const values = String(step.clipPath).match(/[-.\d]+(?=%)/g)!.map(Number);
      assert.ok(values.every(v => v >= 0 && v <= 100));
    }
    const [, x, y] = /translate\(([-.\d]+)px,([-.\d]+)px\)/.exec(String(last.transform))!;
    const originX = frame.left + frame.width * (edge === "left" ? 1 : edge === "right" ? 0 : 0.5);
    const originY = frame.top + (edge === "bottom" ? 0 : frame.height / 2);
    assert.ok(Math.abs(originX + Number(x) - box.left - 22) < 0.01);
    assert.ok(Math.abs(originY + Number(y) - box.top - 22) < 0.01);
  });
}
test("a collapsed anchor has no motion", () => {
  assert.deepEqual(genieFrames(frame, { edge: "bottom", box: { ...frame, width: 0 } }), []);
});
