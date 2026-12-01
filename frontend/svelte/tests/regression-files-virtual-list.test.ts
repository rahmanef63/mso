// Regression harness: a large directory must not render every entry.
//
// Affordance under test: listing 2000 entries renders a bounded slice (< 300 rows) while
// the scrollbar still represents the whole directory. Today `FilesListView` iterates the
// full `entries` array, so opening a big directory creates 2000 DOM rows.
//
// Lane: files lane (virtual list lane) must provide `src/lib/files/files-virtual-window.ts`
// with `computeVirtualWindow` and use it from `FilesListView.svelte`. This file imports the
// agreed helper path on purpose so the suite is red until that lane lands.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HELPER = "../src/lib/files/files-virtual-window.ts";
const PROVIDER = "files lane (virtual list lane)";

async function loadWindowHelper() {
  try {
    return await import(HELPER);
  } catch (error) {
    assert.fail(
      `Missing virtual window helper ${HELPER}: ${(error as Error).message}. ` +
        `TODO ${PROVIDER} must export computeVirtualWindow from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");
const listView = readRel("../src/lib/files/FilesListView.svelte");

const ROW = 44;
const DIRECTORY = { count: 2000, rowHeight: ROW, viewportHeight: 800 };

test("2000 entries render fewer than 300 rows and still represent the whole list", async () => {
  const { computeVirtualWindow } = await loadWindowHelper();
  const top = computeVirtualWindow({ ...DIRECTORY, scrollTop: 0 });
  const rows = top.end - top.start;
  assert.ok(rows > 0, "a visible directory must render at least one row");
  assert.ok(
    rows < 300,
    `listing 2000 entries must render under 300 rows, rendered ${rows}`,
  );
  assert.equal(top.start, 0, "at scroll top the first entry must be rendered");
  assert.ok(
    top.totalHeight >= DIRECTORY.count * ROW,
    "the scroll surface must still represent every entry so the scrollbar is honest",
  );
});

test("scrolling deep into the directory keeps the rendered slice bounded and positioned", async () => {
  const { computeVirtualWindow } = await loadWindowHelper();
  const mid = computeVirtualWindow({ ...DIRECTORY, scrollTop: ROW * 1200 });
  assert.ok(mid.end - mid.start < 300, "deep scroll must not render the whole directory");
  assert.ok(mid.start > 1000, `deep scroll must start near the scrolled row, got ${mid.start}`);
  assert.ok(
    mid.start <= 1200 && mid.end >= 1201,
    "the row at the scroll offset must be inside the rendered slice",
  );
  assert.ok(mid.end <= DIRECTORY.count, "the rendered slice must never overrun the entry count");
});

test("a short directory renders every entry instead of producing an empty or inverted slice", async () => {
  const { computeVirtualWindow } = await loadWindowHelper();
  const small = computeVirtualWindow({ count: 3, rowHeight: ROW, viewportHeight: 800, scrollTop: 0 });
  assert.equal(small.start, 0);
  assert.equal(small.end, 3, "a directory shorter than the viewport must render all of its entries");
  const empty = computeVirtualWindow({ count: 0, rowHeight: ROW, viewportHeight: 800, scrollTop: 0 });
  assert.equal(empty.start, 0);
  assert.equal(empty.end, 0, "an empty directory must render no rows");
});

test("the list view renders a window, not the whole entries array", () => {
  assert.match(
    listView,
    /computeVirtualWindow/,
    "the list view must window the entries through the shared helper",
  );
  // Pins that markup iterates the derived visible slice. A component that still loops
  // over raw `entries` renders every row no matter what the helper returns.
  assert.match(
    listView,
    /\{#each\s+visibleEntries\b/,
    "the list view must iterate the visible slice instead of the full entries array",
  );
  assert.doesNotMatch(
    listView,
    /\{#each\s+entries\b/,
    "the full entries array must not be iterated directly by the list view",
  );
});
