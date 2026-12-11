import assert from "node:assert/strict";
import test from "node:test";
import { monthGrid, sameDay, shiftMonth, weekdayLabels } from "../src/lib/shell/calendar-month.ts";
import { assistCandidates, remainderZone } from "../src/lib/shell/snap-assist.ts";
import type { ShellLayoutState } from "../src/lib/shell/window-store.ts";

test("remainderZone pairs halves and leaves corners alone", () => {
  assert.equal(remainderZone("left"), "right");
  assert.equal(remainderZone("right"), "left");
  assert.equal(remainderZone("top"), "bottom");
  assert.equal(remainderZone("bottom"), "top");
  assert.equal(remainderZone("tl"), null);
  assert.equal(remainderZone("full"), null);
});

test("assistCandidates skips the snapped window and minimized windows", () => {
  const layout: ShellLayoutState = {
    focused: "a",
    order: ["a", "b", "c"],
    windows: {
      a: { id: "a", app: "files", title: "Files", x: 0, y: 0, w: 1, h: 1, z: 1, minimized: false, maximized: false },
      b: { id: "b", app: "editor", title: "Code", x: 0, y: 0, w: 1, h: 1, z: 2, minimized: true, maximized: false },
      c: { id: "c", app: "monitor", title: "Monitor", x: 0, y: 0, w: 1, h: 1, z: 3, minimized: false, maximized: false },
    },
  };
  assert.deepEqual(assistCandidates(layout, "a").map((win) => win.id), ["c"]);
});

test("monthGrid is six Sunday-first weeks and shiftMonth wraps the year", () => {
  assert.deepEqual(weekdayLabels()[0], "Sun");
  const cells = monthGrid(2026, 11);
  assert.equal(cells.length, 42);
  assert.equal(cells[0]?.date.getDay(), 0);
  assert.equal(cells.filter((cell) => cell.inMonth).length, 31);
  assert.equal(sameDay(cells.find((cell) => cell.inMonth && cell.date.getDate() === 11)!.date, new Date(2026, 11, 11)), true);
  assert.deepEqual(shiftMonth(2026, 11, 1), { year: 2027, month: 0 });
});
