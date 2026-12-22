import assert from "node:assert/strict";
import { test } from "node:test";
import { createWindowStore } from "../src/lib/shell/window-store.ts";

test("long sessions keep z values below the pinned layer and keep the stacking order", () => {
  const store = createWindowStore();
  const [pinned, a, b] = ["files", "settings", "inspector"].map((app) => store.openWindow(app, app));
  store.togglePin(pinned);
  for (let i = 0; i < 500; i += 1) store.focusWindow(i % 2 ? a : b);
  const { windows, focused } = store.getState();
  // WindowFrame paints unpinned windows at 10 + z, Snap Assist at 180 and pinned ones at 200 + z.
  for (const win of Object.values(windows)) assert.ok(win.z < 170, `${win.app} z ${win.z}`);
  assert.equal(focused, a);
  assert.ok(windows[a].z > windows[b].z && windows[b].z > windows[pinned].z);
});

test("focusApp returns to the window that already shows the path", () => {
  const store = createWindowStore();
  const first = store.openWindow("editor", "Code Editor", undefined, "/a.ts", { multi: true });
  const second = store.openWindow("editor", "Code Editor", undefined, "/b.ts", { multi: true });
  assert.equal(store.focusApp("editor", "/a.ts"), true);
  const { windows, focused } = store.getState();
  assert.equal(focused, first);
  assert.equal(windows[second].payload, "/b.ts");
});

test("focusApp in exact mode leaves other documents alone when none matches", () => {
  const store = createWindowStore();
  const id = store.openWindow("editor", "Code Editor", undefined, "/b.ts", { multi: true });
  assert.equal(store.focusApp("editor", "/gone.ts", true), false);
  assert.equal(store.getState().windows[id].payload, "/b.ts");
});
