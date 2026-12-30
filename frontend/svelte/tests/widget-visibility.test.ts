import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeWidgetState, setWidgetSize, toggleWidgetFromPicker, type WidgetState } from "../src/lib/shell/widget-registry.ts";
import { availableWidgets, moveVisibleWidget, visibleWidgets } from "../src/lib/shell/widget-visibility.ts";

const saved: WidgetState = { on: true, enabled: ["timer", "cpu", "notes", "clock"], sizes: { timer: "l", notes: "s" } };

test("picker and desktop expose only widgets with implemented content", () => {
  assert.deepEqual(availableWidgets.map((item) => item.id), ["cpu", "mem", "disk", "net", "uptime", "clock", "calendar"]);
  assert.deepEqual(visibleWidgets(saved), ["cpu", "clock"]);
  assert.deepEqual(visibleWidgets({ ...saved, enabled: ["timer", "tasks"] }), []);
});

test("moving a visible widget preserves dormant slots and sizes on reload", () => {
  const moved = moveVisibleWidget(saved, "clock", 0);
  assert.deepEqual(moved.enabled, ["timer", "clock", "notes", "cpu"]);
  assert.deepEqual(normalizeWidgetState(JSON.parse(JSON.stringify(moved))), moved);
  assert.equal(moveVisibleWidget(moved, "notes", 0), moved);
  assert.equal(moveVisibleWidget(moved, "cpu", 1), moved);
  assert.deepEqual(moveVisibleWidget(moved, "clock", 1), saved);
  const resized = setWidgetSize(toggleWidgetFromPicker(moved, "clock"), "cpu", "m");
  assert.deepEqual(resized.sizes, { timer: "l", notes: "s", cpu: "m" });
  assert.deepEqual(resized.enabled, ["timer", "notes", "cpu"]);
});
