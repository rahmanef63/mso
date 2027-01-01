import { test } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_OVERSCAN, rebaseScrollTop, scrollToListRow, visibleRange } from "../src/lib/files/files-window.ts";

// Windowed rendering arithmetic for the Files list. The mounted slice must cover
// the viewport, stay inside the entry count, and reserve the exact scroll height
// the unmounted rows would have occupied.

test("at the top of a long list the window starts at 0 and honours overscan", () => {
  const win = visibleRange({ scrollTop: 0, viewportH: 480, rowH: 48, count: 2000 });
  assert.equal(win.start, 0);
  // 480px viewport = 10 rows, plus overscan below.
  assert.equal(win.end, 10 + DEFAULT_OVERSCAN);
  assert.equal(win.offsetTop, 0);
  assert.equal(win.totalHeight, 2000 * 48);
});

test("scrolling down moves the window and reserves space above it", () => {
  const rowH = 48;
  const win = visibleRange({ scrollTop: rowH * 100, viewportH: 480, rowH, count: 2000, overscan: 4 });
  assert.equal(win.start, 96);
  // Rows 100..109 are visible (480 / 48 = 10), so the window ends at 110 + 4.
  assert.equal(win.end, 114);
  assert.equal(win.offsetTop, 96 * rowH);
  assert.equal(win.totalHeight, 2000 * rowH);
  // Reserved space above + mounted slice + reserved space below = full height.
  const bottom = win.totalHeight - win.end * rowH;
  assert.equal(win.offsetTop + (win.end - win.start) * rowH + bottom, win.totalHeight);
});

test("the window clamps to the entry count at the bottom of the list", () => {
  const count = 50;
  const rowH = 40;
  const win = visibleRange({ scrollTop: (count - 1) * rowH, viewportH: 400, rowH, count, overscan: 5 });
  assert.equal(win.end, count);
  assert.ok(win.start < win.end);
  assert.ok(win.start >= 0);
});

test("a partially visible row is still mounted", () => {
  const win = visibleRange({ scrollTop: 10, viewportH: 100, rowH: 48, count: 300 });
  assert.equal(win.start, 0);
  // 10..110px covered => ceil(110 / 48) = 3 rows, plus overscan.
  assert.ok(win.end >= 3);
});

test("degenerate geometry never produces an inverted or out-of-bounds range", () => {
  for (const input of [
    { scrollTop: 0, viewportH: 0, rowH: 48, count: 0 },
    { scrollTop: 0, viewportH: 480, rowH: 0, count: 10 },
    { scrollTop: -50, viewportH: 480, rowH: 48, count: 10 },
    { scrollTop: Number.NaN, viewportH: Number.NaN, rowH: 48, count: 10 },
    { scrollTop: 0, viewportH: 480, rowH: 48, count: 10, overscan: -3 },
  ]) {
    const win = visibleRange(input);
    assert.ok(win.start >= 0, JSON.stringify(input));
    assert.ok(win.end >= win.start, JSON.stringify(input));
    assert.ok(win.end <= Math.max(0, input.count), JSON.stringify(input));
    assert.ok(win.offsetTop >= 0);
    assert.ok(win.totalHeight >= 0);
  }
});

test("an empty directory reserves no scroll height", () => {
  assert.deepEqual(visibleRange({ scrollTop: 0, viewportH: 480, rowH: 48, count: 0 }), {
    start: 0, end: 0, offsetTop: 0, totalHeight: 0,
  });
});

test("a 2000-entry directory mounts a bounded page, not every row", () => {
  const count = 2000;
  const rowH = 48;
  // Worst case for the mounted count is a tall viewport, still a small fraction.
  const win = visibleRange({ scrollTop: rowH * 900, viewportH: 900, rowH, count });
  const mounted = win.end - win.start;
  assert.ok(mounted <= Math.ceil(900 / rowH) + 2 * DEFAULT_OVERSCAN + 1, `mounted ${mounted}`);
  assert.ok(mounted < count / 10, `mounted ${mounted} of ${count}`);
});

test("offscreen jumps use the list offset inside the nearest scroll owner", (t) => {
  const scroller = { clientHeight: 300, scrollTop: 700, getBoundingClientRect: () => ({ top: 100 }) };
  const list = {
    parentElement: { parentElement: scroller },
    getBoundingClientRect: () => ({ top: 129 - scroller.scrollTop }),
  } as unknown as HTMLElement;
  const saved = Object.getOwnPropertyDescriptor(globalThis, "getComputedStyle");
  Object.defineProperty(globalThis, "getComputedStyle", {
    configurable: true, value: (node: unknown) => ({ overflowY: node === scroller ? "auto" : "visible" }),
  });
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, "getComputedStyle", saved);
    else Reflect.deleteProperty(globalThis, "getComputedStyle");
  });
  scrollToListRow(list, 1000, 20);
  assert.equal(scroller.scrollTop, 29 + 1000 * 20 + 10 - 150);
  scrollToListRow(list, -1, 20);
  assert.ok(scroller.scrollTop > 0);
  scrollToListRow(list, 1, 20);
  assert.equal(scroller.scrollTop, 0);
});

test("the mounted count stays stable as the user scrolls a long list", () => {
  const rowH = 48;
  const spans = [];
  for (let i = 0; i < 400; i += 1) {
    const win = visibleRange({ scrollTop: rowH * i * 5, viewportH: 600, rowH, count: 2000 });
    spans.push(win.end - win.start);
  }
  // A uniform row height means every window is the same size except at the very
  // end, where the list clamps. No position may balloon.
  assert.ok(Math.max(...spans) <= Math.ceil(600 / rowH) + 2 * DEFAULT_OVERSCAN + 1);
});

test("a pitch correction keeps the anchored row in place", () => {
  // The measured pitch grew from 48 to 49 while row 100 was at the viewport top.
  // The list is now 2000px taller, so the scroll offset must grow by the same
  // amount or the user is thrown 2000px up the list.
  const next = rebaseScrollTop({ scrollTop: 4800, oldRowH: 48, newRowH: 49, anchorIndex: 100 });
  assert.equal(next, 4800 + 100);
  // The anchor row is still at the same distance from the top of the list.
  assert.equal(next - 100 * 49, 4800 - 100 * 48);
});

test("rebase never produces a negative scroll offset", () => {
  for (const input of [
    { scrollTop: 0, oldRowH: 49, newRowH: 48, anchorIndex: 0 },
    { scrollTop: 10, oldRowH: 60, newRowH: 40, anchorIndex: 5 },
    { scrollTop: Number.NaN, oldRowH: 48, newRowH: 49, anchorIndex: 3 },
  ]) {
    const next = rebaseScrollTop(input);
    assert.ok(Number.isFinite(next), JSON.stringify(input));
    assert.ok(next >= 0, JSON.stringify(input));
  }
});
