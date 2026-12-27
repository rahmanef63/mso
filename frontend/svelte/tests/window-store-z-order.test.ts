import assert from "node:assert/strict";
import { test } from "node:test";
import { createWindowStore, windowLayer, windowsFrontToBack } from "../src/lib/shell/window-store.ts";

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

test("Inspector follows frame layers when pinning without moving focus", () => {
  const store = createWindowStore();
  const a = store.openWindow("files", "Files");
  const b = store.openWindow("inspector", "Inspector");
  const stack = () => windowsFrontToBack(store.getState()).map((win) => [win.id, windowLayer(win)]);
  assert.deepEqual(stack(), [[b, 12], [a, 11]]);
  store.togglePin(a);
  assert.deepEqual(stack(), [[a, 201], [b, 12]]);
  assert.equal(store.getState().focused, b);
  store.togglePin(a);
  assert.deepEqual(stack(), [[b, 12], [a, 11]]);
  assert.deepEqual(store.getState().order, [a, b]);
});

test("opening AI Models from pinned Alfa reveals Settings and retains pin and draft window", () => {
  const store = createWindowStore();
  const alfa = store.openWindow("assistant", "Alfa");
  store.togglePin(alfa);
  const unrelated = store.openWindow("files", "Files");
  store.togglePin(unrelated);
  store.revealSettingsFromAssistant(alfa);
  assert.equal(store.getState().windows[alfa].minimized, false);
  const settings = store.openWindow("settings", "Settings");
  store.revealSettingsFromAssistant(unrelated);
  assert.equal(store.getState().windows[unrelated].minimized, false);
  store.revealSettingsFromAssistant(alfa);
  assert.equal(store.getState().focused, settings);
  assert.equal(store.getState().windows[alfa].minimized, true);
  store.restoreWindow(alfa);
  assert.equal(store.getState().focused, alfa);
  assert.equal(store.getState().windows[alfa].pinned, true);
});
