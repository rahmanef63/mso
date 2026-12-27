import { test } from "node:test";
import assert from "node:assert/strict";
import { DOCK_APPS } from "../src/lib/shell/shell-registry.ts";
import { designProfileFor, initialWindowRect, SHELL_DESIGN_PROFILES, WINDOW_ROLES } from "../src/lib/shell/shell-design.ts";
import {
  clearAllWinState,
  clearWinState,
  getWinState,
  setWinState,
} from "../src/lib/shell/window-feature-state.ts";
import { createWindowStore } from "../src/lib/shell/window-store.ts";

test("designProfileFor returns distinct Settings and Files presentations for all five shells", () => {
  const settingsModes = new Set(Object.values(SHELL_DESIGN_PROFILES).map((p) => p.settingsNavigation));
  const filesModes = new Set(Object.values(SHELL_DESIGN_PROFILES).map((p) => p.filesVariant));
  assert.equal(settingsModes.size, 5);
  assert.equal(filesModes.size, 5);

  assert.equal(designProfileFor("macos").filesVariant, "finder");
  assert.equal(designProfileFor("windows").filesVariant, "explorer");
  assert.equal(designProfileFor("ios").filesVariant, "ios-files");
  assert.equal(designProfileFor("android").filesVariant, "android-files");
  assert.equal(designProfileFor("dashboard").filesVariant, "dashboard");

  assert.equal(designProfileFor("ios").mobileNavigation, "ios");
  assert.equal(designProfileFor("android").mobileNavigation, "android");
  assert.equal(designProfileFor("macos").mobileNavigation, "none");
  assert.equal(designProfileFor("windows").windowed, true);
  assert.equal(designProfileFor("dashboard").windowed, false);
});

test("window-feature-state isolates two Files windows and preserves drafts until exact window closes", () => {
  clearAllWinState();
  const ws = createWindowStore();
  const w1 = ws.openWindow("files", "Files", undefined, "/home/a", { multi: true });
  const w2 = ws.openWindow("files", "Files", undefined, "/home/b", { multi: true });

  setWinState(w1, "files.path", "/home/a/sub");
  setWinState(w2, "files.path", "/home/b/docs");
  ws.setWindowPayload(w1, "/home/a/sub");
  ws.setWindowPayload(w2, "/home/b/docs");

  assert.equal(getWinState(w1, "files.path", "~"), "/home/a/sub");
  assert.equal(getWinState(w2, "files.path", "~"), "/home/b/docs");
  assert.equal(ws.getState().windows[w1].payload, "/home/a/sub");
  assert.equal(ws.getState().windows[w2].payload, "/home/b/docs");

  // Closing w1 clears ONLY w1 state while w2 keeps its path and draft intact.
  clearWinState(w1);
  ws.closeWindow(w1);
  assert.equal(getWinState(w1, "files.path", "~"), "~");
  assert.equal(getWinState(w2, "files.path", "~"), "/home/b/docs");
  clearAllWinState();
});

test("each launcher has an opening size that fits the available work area", () => {
  assert.deepEqual(Object.keys(WINDOW_ROLES).sort(), DOCK_APPS.map(({ app }) => app).sort());
  for (const { app } of DOCK_APPS) {
    for (const bounds of [{ width: 720, height: 320 }, { width: 1366, height: 740 }, { width: 1920, height: 980 }]) {
      const { x, y, w, h } = initialWindowRect(app, bounds);
      assert.ok(x >= 0 && y >= 0 && x + w <= bounds.width && y + h <= bounds.height, app);
    }
  }
  const bounds = { width: 1600, height: 1000 };
  assert.ok(initialWindowRect("workflows", bounds).w > initialWindowRect("files", bounds).w);
  assert.ok(initialWindowRect("files", bounds).w > initialWindowRect("clipboard", bounds).w);
});

test("Files and Settings open at their reference size only on macOS and fit smaller work areas", () => {
  const bounds = { width: 1512, height: 880 };
  const desktop = initialWindowRect("files", bounds, "macos");
  assert.deepEqual(desktop, { w: 1200, h: 600, x: 156, y: 140 });
  assert.deepEqual(initialWindowRect("files", bounds, "windows"), initialWindowRect("files", bounds));
  assert.deepEqual(initialWindowRect("files", { width: 720, height: 480 }, "macos"), { w: 672, h: 432, x: 24, y: 24 });
  assert.deepEqual(initialWindowRect("settings", bounds, "macos"), { w: 750, h: 600, x: 381, y: 140 });
  assert.deepEqual(initialWindowRect("settings", bounds, "windows"), initialWindowRect("settings", bounds));
  assert.deepEqual(initialWindowRect("settings", { width: 720, height: 480 }, "macos"), { w: 672, h: 432, x: 24, y: 24 });
});
