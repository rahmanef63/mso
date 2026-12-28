import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_GRID_OVERSCAN_ROWS,
  GRID_WINDOW_THRESHOLD,
  visibleGridRange,
} from "../src/lib/files/files-grid-window.ts";
import {
  DEFAULT_THUMB_WIDTH,
  buildThumbnailUrl,
} from "../src/lib/files/files-extended-api.ts";

test("visibleGridRange mounts a bounded column-aligned slice for large directories", () => {
  const count = 2_000;
  const columns = 5;
  const rowH = 150;
  const win = visibleGridRange({ scrollTop: 0, viewportH: 600, rowH, columns, count });

  assert.equal(win.start, 0);
  assert.equal(win.start % columns, 0);
  // 600px / 150px = 4 visible rows + DEFAULT_GRID_OVERSCAN_ROWS below.
  assert.equal(win.endRow, 4 + DEFAULT_GRID_OVERSCAN_ROWS);
  assert.equal(win.end, (4 + DEFAULT_GRID_OVERSCAN_ROWS) * columns);
  assert.equal(win.totalRows, Math.ceil(count / columns));
  assert.equal(win.padTop, 0);
  assert.equal(win.totalHeight, 400 * rowH);
  assert.equal(win.padTop + (win.endRow - win.startRow) * rowH + win.padBottom, win.totalHeight);
  assert.ok(win.end - win.start < 100, `expected bounded mounted cells, got ${win.end - win.start}`);
});

test("visibleGridRange keeps column-0 alignment and exact vertical spacer sum while scrolling", () => {
  const count = 1_003;
  const columns = 4;
  const rowH = 148;
  const win = visibleGridRange({ scrollTop: rowH * 50, viewportH: 592, rowH, columns, count, overscan: 2 });

  assert.equal(win.startRow, 48);
  assert.equal(win.start, 48 * columns);
  assert.equal(win.start % columns, 0, "mounted slice must begin on column 0");
  assert.equal(win.endRow, 56);
  assert.equal(win.end, 56 * columns);
  assert.equal(win.padTop, 48 * rowH);
  assert.equal(win.padTop + (win.endRow - win.startRow) * rowH + win.padBottom, win.totalHeight);
});

test("visibleGridRange clamps partial final row cleanly at bottom", () => {
  const count = 251;
  const columns = 4;
  const rowH = 140;
  const totalRows = Math.ceil(count / columns);
  const win = visibleGridRange({ scrollTop: (totalRows - 2) * rowH, viewportH: 560, rowH, columns, count });

  assert.equal(win.endRow, totalRows);
  assert.equal(win.end, count);
  assert.equal(win.padBottom, 0);
  assert.equal(win.start % columns, 0);
  assert.ok(win.end > win.start);
});

test("visibleGridRange handles degenerate geometry without NaN or inverted bounds", () => {
  assert.equal(GRID_WINDOW_THRESHOLD, 200);
  for (const input of [
    { scrollTop: 0, viewportH: 0, rowH: 148, columns: 4, count: 0 },
    { scrollTop: 0, viewportH: 600, rowH: 0, columns: 4, count: 500 },
    { scrollTop: -100, viewportH: 600, rowH: 148, columns: 0, count: 500 },
    { scrollTop: Number.NaN, viewportH: Number.NaN, rowH: 148, columns: Number.NaN, count: 500 },
  ]) {
    const win = visibleGridRange(input);
    assert.ok(win.start >= 0 && win.end >= win.start && win.end <= Math.max(0, input.count));
    assert.ok(win.padTop >= 0 && win.padBottom >= 0 && win.totalHeight >= 0);
  }
});

test("buildThumbnailUrl builds /api/v1/fs/raw thumb URL, clamps width, honors bridge, and rejects traversal", () => {
  const web = { surface: "web" as const, apiBaseOrigin: null };
  assert.equal(DEFAULT_THUMB_WIDTH, 256);
  assert.equal(
    buildThumbnailUrl("/srv/photos/pic 1.jpg", DEFAULT_THUMB_WIDTH, web),
    "/api/v1/fs/raw?path=%2Fsrv%2Fphotos%2Fpic+1.jpg&thumb=1&w=256",
  );
  assert.equal(
    buildThumbnailUrl("/srv/photos/a.png", 10, web),
    "/api/v1/fs/raw?path=%2Fsrv%2Fphotos%2Fa.png&thumb=1&w=32",
  );
  assert.equal(
    buildThumbnailUrl("/srv/photos/a.png", 9999, web),
    "/api/v1/fs/raw?path=%2Fsrv%2Fphotos%2Fa.png&thumb=1&w=1024",
  );
  const desktop = { surface: "tauri-desktop" as const, apiBaseOrigin: "http://127.0.0.1:3000" };
  assert.equal(
    buildThumbnailUrl("/srv/photos/a.png", 256, desktop),
    "http://127.0.0.1:3000/api/v1/fs/raw?path=%2Fsrv%2Fphotos%2Fa.png&thumb=1&w=256",
  );
  assert.throws(() => buildThumbnailUrl("/srv/../etc/passwd", 256, web), /parent traversal/);
});

test("FilesGridView wires virtual windowing, server thumbnails, lazy loading, and error fallback", () => {
  const view = readFileSync(new URL("../src/lib/files/FilesGridView.svelte", import.meta.url), "utf8");
  assert.match(view, /files-grid-window/, "FilesGridView must import files-grid-window");
  assert.match(view, /visibleGridRange/, "FilesGridView must call visibleGridRange");
  assert.match(view, /watchScroll/, "FilesGridView must attach watchScroll");
  assert.match(view, /data-windowed=/, "FilesGridView must expose data-windowed attribute");
  const list = readFileSync(new URL("../src/lib/files/FilesListView.svelte", import.meta.url), "utf8");
  const label = readFileSync(new URL("../src/lib/files/FilesEntryLabel.svelte", import.meta.url), "utf8");
  const thumb = readFileSync(new URL("../src/lib/files/FileThumbnail.svelte", import.meta.url), "utf8");
  assert.match(view, /<FileThumbnail [^>]*allowOriginal>/);
  assert.match(list, /<FilesEntryLabel [^>]*thumbnails=/);
  assert.match(label, /<FileThumbnail [^>]*>/);
  assert.doesNotMatch(list + label, /allowOriginal/);
  assert.match(thumb, /buildThumbnailUrl/, "FilesGridView must request server-resized thumbnails");
  assert.match(thumb, /loading="lazy"/, "FilesGridView thumbnails must use loading=lazy");
  assert.match(thumb, /onerror=/, "FilesGridView thumbnails must handle fallback on error");
  assert.match(thumb, /buildRawFileUrl/, "FilesGridView must support fallback to raw URL before badge");
});
