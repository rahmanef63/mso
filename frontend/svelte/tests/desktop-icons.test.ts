import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DESKTOP_ICON_ORDER_KEY,
  moveDesktopIcon,
  orderDesktopIcons,
  readDesktopIconOrder,
  visibleDesktopIcons,
  writeDesktopIconOrder,
} from "../src/lib/shell/desktop-icons-data.ts";
import {
  clampIconPoint,
  dragRect,
  rectsOverlap,
  defaultIconPositions,
  DESKTOP_ICON_POS_KEY,
  gridPoint,
  normalizeIconPositions,
  readDesktopIconPositions,
  readSavedIconPositions,
  writeDesktopIconPositions,
} from "../src/lib/shell/desktop-icon-pos.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => void map.set(key, value),
  };
}

function appsOf(icons: readonly { readonly app: string }[]): string[] {
  return icons.map((icon) => icon.app);
}

test("the desktop icon order has its own versioned storage key", () => {
  assert.equal(DESKTOP_ICON_ORDER_KEY, "mso:desktop-icon-order");
});

test("saved order is normalised: duplicates and non-strings are dropped", () => {
  const storage = memoryStorage({
    [DESKTOP_ICON_ORDER_KEY]: JSON.stringify([" settings ", "files", "settings", 42, "", "terminal"]),
  });
  assert.deepEqual(readDesktopIconOrder(storage), ["settings", "files", "terminal"]);
});

test("orderDesktopIcons puts saved known icons first and drops unknown ids", () => {
  const icons = [{ app: "a" }, { app: "b" }, { app: "c" }, { app: "d" }];
  const arranged = orderDesktopIcons(icons, ["c", "gone", "c", "a"]);
  assert.deepEqual(appsOf(arranged), ["c", "a", "b", "d"]);
});

test("new icons append after the saved arrangement instead of disappearing", () => {
  const icons = [{ app: "old-1" }, { app: "old-2" }, { app: "new-1" }, { app: "new-2" }];
  const arranged = orderDesktopIcons(icons, ["old-2", "old-1"]);
  assert.deepEqual(appsOf(arranged), ["old-2", "old-1", "new-1", "new-2"]);
});

test("role filtering skips a hidden owner-only icon without losing the saved order", () => {
  const visible = orderDesktopIcons(visibleDesktopIcons("viewer"), ["terminal", "settings", "files"]);
  assert.deepEqual(appsOf(visible).slice(0, 2), ["settings", "files"]);
  assert.equal(appsOf(visible).includes("terminal"), false);
  assert.equal(visible.length, visibleDesktopIcons("viewer").length);
});

test("moveDesktopIcon moves the first icon onto the last and the last onto the first", () => {
  const base = ["a", "b", "c", "d"];
  // The item lands in the target's original slot: the last slot is reachable from the
  // first position, and dropping upward lands before the target.
  assert.deepEqual(moveDesktopIcon(base, "a", "d"), ["b", "c", "d", "a"]);
  assert.deepEqual(moveDesktopIcon(base, "d", "a"), ["d", "a", "b", "c"]);
});

test("moveDesktopIcon moves one slot down onto an adjacent icon", () => {
  const base = ["a", "b", "c", "d"];
  assert.deepEqual(moveDesktopIcon(base, "a", "b"), ["b", "a", "c", "d"]);
  assert.deepEqual(moveDesktopIcon(base, "a", "c"), ["b", "c", "a", "d"]);
});

test("unknown, equal and no-op moves return the same array", () => {
  const base = ["a", "b", "c"];
  assert.equal(moveDesktopIcon(base, "missing", "a"), base);
  assert.equal(moveDesktopIcon(base, "a", "missing"), base);
  assert.equal(moveDesktopIcon(base, "a", "a"), base);
});

test("a written order round-trips through the same storage", () => {
  const storage = memoryStorage();
  assert.equal(writeDesktopIconOrder(["terminal", "files", "settings"], storage), true);
  assert.deepEqual(readDesktopIconOrder(storage), ["terminal", "files", "settings"]);
});

test("missing, corrupt and blocked storage fall back to the default order", () => {
  assert.deepEqual(readDesktopIconOrder(memoryStorage()), []);
  assert.deepEqual(readDesktopIconOrder(memoryStorage({ [DESKTOP_ICON_ORDER_KEY]: "{not json" })), []);
  assert.deepEqual(readDesktopIconOrder(null), []);

  const failing = {
    getItem: () => null,
    setItem: () => {
      throw new Error("QuotaExceededError");
    },
  };
  assert.equal(writeDesktopIconOrder(["files"], failing), false);
  assert.equal(writeDesktopIconOrder(["files"], null), false);
});

test("desktop icons start in columns and a saved spot survives junk", () => {
  assert.deepEqual(gridPoint(0), { x: 0, y: 0 });
  assert.deepEqual(gridPoint(6), { x: 88, y: 0 });
  const apps = ["files", "terminal"];
  assert.deepEqual(defaultIconPositions(apps).files, { x: 0, y: 0 });
  const next = normalizeIconPositions({ files: { x: 40.2, y: 12 }, terminal: { x: "no" }, gone: { x: 9, y: 9 } }, apps);
  assert.deepEqual(next.files, { x: 40, y: 12 });
  assert.deepEqual(next.terminal, gridPoint(1));
});

test("a selection box uses either drag corner and hits an icon inside it", () => {
  const box = dragRect(80, 40, 10, 120);
  assert.deepEqual(box, { x: 10, y: 40, w: 70, h: 80 });
  assert.equal(rectsOverlap(box, { x: 20, y: 50, w: 40, h: 40 }), true);
  assert.equal(rectsOverlap(box, { x: 200, y: 50, w: 40, h: 40 }), false);
});

test("a dragged icon stays inside the desktop", () => {
  assert.deepEqual(clampIconPoint({ x: -20, y: 400 }, { w: 200, h: 200 }), { x: 0, y: 104 });
  assert.deepEqual(clampIconPoint({ x: 40, y: 10 }, { w: 200, h: 200 }), { x: 40, y: 10 });
});

test("icon positions round-trip and ignore a blocked store", () => {
  const storage = memoryStorage();
  const points = { files: { x: 12, y: 24 } };
  assert.equal(writeDesktopIconPositions(points, storage), true);
  assert.equal(storage.map.get(DESKTOP_ICON_POS_KEY)?.includes("\"x\":12"), true);
  assert.deepEqual(readDesktopIconPositions(["files", "terminal"], storage).files, { x: 12, y: 24 });
  assert.deepEqual(readSavedIconPositions(["files", "terminal"], storage).files, { x: 12, y: 24 });
  assert.equal(readSavedIconPositions(["files", "terminal"], storage).terminal, undefined);
  assert.deepEqual(readDesktopIconPositions(["files"], null).files, { x: 0, y: 0 });
  assert.deepEqual(readSavedIconPositions(["files"], null), {});
});

test("placing a shortcut exchanges occupied cells and leaves unoccupied positions alone", async () => {
  const { placeShortcuts, gridPoint } = await import("../src/lib/shell/desktop-icon-pos.ts");
  const origins = { files: gridPoint(0) };
  const layout = { files: gridPoint(1), editor: gridPoint(1), docs: gridPoint(2) };
  assert.deepEqual(placeShortcuts(layout, origins), { files: gridPoint(1), editor: gridPoint(0), docs: gridPoint(2) });
  const free = { ...layout, files: gridPoint(3) };
  assert.deepEqual(placeShortcuts(free, origins), free);
});
