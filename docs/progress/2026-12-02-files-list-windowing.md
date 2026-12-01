# Files list windowed rendering (R2 regression)

## Problem

V1 rendered the Files list on a large directory by mounting only the visible
window plus overscan (`frontend/slices/appshell/lib/use-viewport-window.ts`).
That hook was lost with the React tree. `frontend/svelte/src/lib/files/FilesListView.svelte`
rendered every entry, so a directory with 2000 entries produced 2000 `<li>` rows
and about 28 000 DOM nodes under the list.

## Change

- New dependency-free primitive `frontend/svelte/src/lib/files/files-window.ts`:
  - `visibleRange({ scrollTop, viewportH, rowH, count, overscan })` is the pure
    window arithmetic (start/end/offsetTop/totalHeight).
  - `scrollMetrics(el)` maps the list box to the scrolling ancestor's metrics, so
    the list can sit below a toolbar without lying about its own scroll offset.
  - `watchScroll(el, fn)` attaches one coalesced scroll/resize/`ResizeObserver`
    listener and returns the cleanup.
- `FilesListView.svelte` gates windowing at 200 entries, mounts the window slice,
  and reserves the unmounted rows as list padding. Row pitch is measured once per
  frame from the first rendered row (row box + list gap).
- `frontend/svelte/tests/files-window.test.ts` pins the arithmetic: viewport
  coverage, clamping at both ends, overscan, degenerate geometry, and the
  bounded mounted count for 2000 rows.

## Measured DOM nodes, 2000-entry directory (Chromium, 1440x900)

| Surface | Before | After |
|---|---|---|
| List rows mounted | 2000 | 14 |
| Nodes under `.entry-list` | 28 000 | 196 |
| Document nodes with Files open (list) | 28 790 | 986 |

Window coverage was verified at 0%, 15%, 50%, 90% and 100% scroll: no blank band
in the mounted slice, the last row is reachable, and the window stays pinned at the
end after the measured row pitch corrects itself (48px fallback to 49px actual).

## Limits

- The icon grid was left non-virtualized (still 2000 cells / 20 000 nodes for 2000
  entries). Grid cells mix heights: an image thumbnail, document art, and the inline
  rename form all size differently, so uniform-row windowing either clips the rename
  control or makes the bottom spacer lie. V1 skipped grid for the same reason.
  Windowing it accurately needs per-row measured offsets, which is a separate change.
- The list assumes a uniform row height. A row that wraps at very narrow widths
  drifts the window by that delta. The 48 px fallback is corrected on the first
  measured frame, and `rebaseToPitch` keeps the anchored row in place during that
  correction.
- An inline rename or delete confirmation is not pinned into the window. The draft
  text and the confirmation target live in `FilesManager` state, so scrolling the row
  away only drops its chrome; scrolling back re-renders it with the same draft. This
  was verified: a rename draft of `renamed.txt` survived scrolling 40 000px away and
  back.
