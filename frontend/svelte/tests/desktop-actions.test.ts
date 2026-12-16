import { test } from "node:test";
import assert from "node:assert/strict";
import { cornerAction, nextIndex, recentApps } from "../src/lib/shell/desktop-actions.ts";
import { createWindowStore } from "../src/lib/shell/window-store.ts";

test("desktop switcher prioritizes focus and uses the latest window for each app", () => {
  const store = createWindowStore();
  const first = store.openWindow("files", "Documents");
  const second = store.openWindow("files", "Downloads", undefined, undefined, { multi: true });
  const editor = store.openWindow("editor", "Code");
  store.focusWindow(first);
  store.minimizeWindow(first);
  const { windows, focused } = store.getState();
  assert.deepEqual(recentApps(Object.values(windows), focused).map(w => w.id), [editor, first]);
  assert.deepEqual(recentApps(Object.values(windows), second).map(w => w.id), [second, editor]);
  assert.equal(nextIndex(0, true, 3), 2);
  assert.equal(nextIndex(2, false, 3), 0);
  assert.equal(nextIndex(0, false, 0), 0);
});

test("macOS pointer corners leave the Apple menu and out-of-viewport positions alone", () => {
  const action = (x: number, y: number) => cornerAction(x, y, 1200, 760);
  assert.equal(action(1199, 0), "overview");
  assert.equal(action(0, 759), "search");
  assert.equal(action(1194, 754), "desktop");
  for (const [x, y] of [[0, 0], [0, -1], [-1, 759], [1200, 2], [0, 760], [1193, 759], [1150, 599]]) {
    assert.equal(action(x, y), null);
  }
});
