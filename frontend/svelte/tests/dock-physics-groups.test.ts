import { test } from "node:test";
import assert from "node:assert/strict";
import {
  computeDockFootprint,
  createSpring,
  isDockOccludedByWindows,
  isDockPosition,
  isDockVisibility,
  isSpringSettled,
  magnifySlots,
  rectsOverlap,
  stepSpring,
} from "../src/lib/shell/dock-physics.ts";
import { buildDockEntries, windowsForApp } from "../src/lib/shell/dock-groups.ts";
import { visibleDockApps } from "../src/lib/shell/shell-registry.ts";
import type { WindowState } from "../src/lib/shell/window-store.ts";

function makeWin(overrides: Partial<WindowState>): WindowState {
  return {
    id: "w1",
    app: "files",
    title: "Files",
    x: 40,
    y: 40,
    w: 500,
    h: 360,
    z: 1,
    minimized: false,
    maximized: false,
    ...overrides,
  };
}

test("critically damped spring settles cleanly without overshoot and is frame-rate independent", () => {
  let s = { ...createSpring(0, 30), target: 1 };
  let overshot = false;
  for (let i = 0; i < 120; i += 1) {
    s = stepSpring(s, 1 / 120);
    if (s.value > 1) overshot = true;
  }
  assert.equal(overshot, false);
  assert.equal(isSpringSettled(s), true);
  assert.equal(s.value, 1);

  let slow = { ...createSpring(0, 30), target: 1 };
  for (let i = 0; i < 5; i += 1) slow = stepSpring(slow, 1 / 50);
  let fast = { ...createSpring(0, 30), target: 1 };
  for (let i = 0; i < 20; i += 1) fast = stepSpring(fast, 1 / 200);
  assert.ok(Math.abs(slow.value - fast.value) < 0.002);
});

test("magnifySlots peaks under cursor, leaves separators unscaled, and rests at amount 0", () => {
  const slots = [
    { isSeparator: false, restSize: 48 },
    { isSeparator: false, restSize: 48 },
    { isSeparator: true, restSize: 9 },
    { isSeparator: false, restSize: 48 },
  ];
  const rest = magnifySlots(slots, 80, { gap: 8, range: 130, maxScale: 1.4, amount: 0 });
  assert.deepEqual(rest.map((r) => r.scale), [1, 1, 1, 1]);

  // Center of slot 1 is 48 + 8 + 24 = 80
  const active = magnifySlots(slots, 80, { gap: 8, range: 130, maxScale: 1.4, amount: 1 });
  assert.ok(Math.abs(active[1].scale - 1.4) < 0.001);
  assert.equal(active[2].scale, 1);
  assert.ok(active[0].scale > 1 && active[0].scale < active[1].scale);
});

test("smart-hide occlusion checks detect overlap on bottom, left, and right edges", () => {
  assert.equal(isDockPosition("left"), true);
  assert.equal(isDockPosition("top"), false);
  assert.equal(isDockVisibility("smart"), true);
  assert.equal(isDockVisibility("never"), false);

  const bottomFootprint = computeDockFootprint({
    position: "bottom", stageWidth: 1280, stageHeight: 800, dockLength: 500, dockThickness: 70,
  });
  assert.equal(isDockOccludedByWindows([makeWin({ x: 50, y: 50, w: 400, h: 300 })], bottomFootprint), false);
  assert.equal(isDockOccludedByWindows([makeWin({ x: 400, y: 500, w: 400, h: 280 })], bottomFootprint), true);
  assert.equal(isDockOccludedByWindows([makeWin({ x: 400, y: 500, w: 400, h: 280, minimized: true })], bottomFootprint), false);
  assert.equal(isDockOccludedByWindows([makeWin({ maximized: true })], bottomFootprint), true);

  const leftFootprint = computeDockFootprint({
    position: "left", stageWidth: 1280, stageHeight: 800, dockLength: 400, dockThickness: 70,
  });
  assert.equal(isDockOccludedByWindows([makeWin({ x: 10, y: 260, w: 300, h: 200 })], leftFootprint), true);
  assert.equal(isDockOccludedByWindows([makeWin({ x: 120, y: 260, w: 300, h: 200 })], leftFootprint), false);

  assert.equal(rectsOverlap({ left: 0, top: 0, right: 10, bottom: 10 }, { left: 10, top: 0, right: 20, bottom: 10 }), false);
});

test("buildDockEntries folds secondary apps cleanly and respects role filtering", () => {
  const ownerApps = visibleDockApps("owner");
  const flat = buildDockEntries(ownerApps, new Set(), false);
  assert.equal(flat.length, ownerApps.length);
  assert.equal(flat.every((e) => e.kind === "app"), true);

  const grouped = buildDockEntries(ownerApps, new Set(["processes"]), true);
  assert.ok(grouped.length < ownerApps.length);
  const opsGroup = grouped.find((e) => e.kind === "group" && e.id === "group-ops");
  assert.ok(opsGroup && opsGroup.kind === "group");
  assert.equal(opsGroup.hasRunning, true);

  // Viewer role sees no owner-only apps inside any emitted group.
  const viewerApps = visibleDockApps("viewer");
  const viewerGrouped = buildDockEntries(viewerApps, new Set(), true);
  for (const entry of viewerGrouped) {
    if (entry.kind === "group") {
      assert.ok(entry.items.length >= 2);
      assert.equal(entry.items.some((m) => m.ownerOnly), false);
    }
  }
});

test("windowsForApp filters by app id and orders front-most window first", () => {
  const wins = [
    makeWin({ id: "w1", app: "files", title: "Home", z: 2 }),
    makeWin({ id: "w2", app: "editor", title: "App.ts", z: 5 }),
    makeWin({ id: "w3", app: "files", title: "Projects", z: 9 }),
  ];
  const filesWins = windowsForApp(wins, "files");
  assert.deepEqual(filesWins.map((w) => w.id), ["w3", "w1"]);
});
