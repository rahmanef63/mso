// Regression harness: the Files list must window a large directory.
//
// Before the fix, a 2,000-entry directory mounted 2,000 rows (27,882 nodes). The
// affordance is "a big directory stays usable", which is a windowing guarantee, not a
// particular implementation. This imports the real helper from the lane that fixed it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const HELPER = "../src/lib/files/files-window.ts";
const PROVIDER = "files lane (R2 virtualisation)";

async function loadWindowHelper() {
  try {
    return await import(HELPER);
  } catch (error) {
    assert.fail(
      `Missing window helper ${HELPER}: ${(error as Error).message}. ` +
        `TODO ${PROVIDER} must export visibleRange from that path.`,
    );
  }
}

const readRel = (rel: string) => readFileSync(new URL(rel, import.meta.url), "utf8");

test("a 2000-row list mounts a bounded slice, not every row", async () => {
  const { visibleRange } = await loadWindowHelper();
  const range = visibleRange({ scrollTop: 0, viewportH: 800, rowH: 32, count: 2000, overscan: 6 });
  const mounted = range.end - range.start;
  assert.ok(mounted > 0, "the window must contain rows");
  assert.ok(mounted < 100, `a 2000-row list must mount a slice, got ${mounted} rows`);
});

test("scrolling to the end keeps the window inside the list", async () => {
  const { visibleRange } = await loadWindowHelper();
  // a real end-of-list scroll: total height minus one viewport
  const endScrollTop = 2000 * 32 - 800;
  const range = visibleRange({ scrollTop: endScrollTop, viewportH: 800, rowH: 32, count: 2000, overscan: 6 });
  assert.ok(range.end <= 2000, `window must clamp to count, got end=${range.end}`);
  assert.ok(range.start >= 0, `window start must not go negative, got ${range.start}`);
  assert.ok(range.end > range.start, "the final window must contain rows");
});

test("overscan widens the window on both sides without escaping the list", async () => {
  const { visibleRange } = await loadWindowHelper();
  const tight = visibleRange({ scrollTop: 3200, viewportH: 800, rowH: 32, count: 2000, overscan: 0 });
  const loose = visibleRange({ scrollTop: 3200, viewportH: 800, rowH: 32, count: 2000, overscan: 6 });
  assert.ok(loose.start <= tight.start, "overscan must not move the top edge inward");
  assert.ok(loose.end >= tight.end, "overscan must not move the bottom edge inward");
  assert.ok(loose.start >= 0 && loose.end <= 2000, "overscan must clamp to the list bounds");
});

test("an empty list yields an empty window", async () => {
  const { visibleRange } = await loadWindowHelper();
  const range = visibleRange({ scrollTop: 0, viewportH: 800, rowH: 32, count: 0, overscan: 6 });
  assert.equal(range.end - range.start, 0, "zero rows must mount zero rows");
});

test("the list view actually uses the window helper", () => {
  const view = readRel("../src/lib/files/FilesListView.svelte");
  const viewport = readRel("../src/lib/files/finder-list-window.svelte.ts");
  assert.match(view, /import \{ listViewport \} from "\.\/finder-list-window\.svelte\.ts"/);
  assert.match(view, /const list = listViewport\(/);
  assert.match(view, /\{#each list\.mounted as /, "only the mounted slice is rendered");
  assert.match(viewport, /import \{[^}]*\bvisibleRange\b[^}]*\} from "\.\/files-window\.ts"/);
  assert.match(viewport, /const range = \$derived\(windowed\s*\? visibleRange\(/);
  assert.match(viewport, /rows\?\.slice\(range\.start, range\.end\)/, "expanded rows must be windowed");
  assert.match(viewport, /entries\.slice\(range\.start, range\.end\)/, "flat rows must be windowed");
});
