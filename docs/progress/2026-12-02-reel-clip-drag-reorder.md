# Reel timeline pointer-drag clip reorder (R3)

## Problem

v1 `reel-editor/components/clip-block.tsx` + `timeline.tsx` reordered clips by dragging
(`onDragStart(e, clip, mode)` -> `onClipDrag`). The v2 port to
`frontend/svelte/src/lib/creative/ReelTimeline.svelte` dropped that path: the only reorder
was the `<` / `>` button pair, so a mouse/touch user had to click arrows instead of moving a
clip.

## Change

- `frontend/svelte/src/lib/creative/reel-reorder.ts` (new): pure `dropIndexFromPointer`
  maps a lane-relative pointer x over measured clip slots to the nearest insertion gap, then
  to the destination array index after the dragged clip is removed. Clamps to lane bounds,
  returns `null` on degenerate geometry.
- `frontend/svelte/src/lib/creative/reel-clip-drag.svelte.ts` (new): pointer plumbing.
  Measures `.clip-slot` boxes relative to `.video-lane` on pointerdown, applies a 4px drag
  threshold so a plain click still selects, sets pointer capture only once the threshold is
  crossed, and reports an indicator x for the current drop gap.
- `ReelTimeline.svelte`: `clip-slot` carries the drag handlers, `.dropping`/`.dragging` styles
  and a `.drop-indicator` bar at the target gap. The `<` / `>` buttons are unchanged and stay
  the keyboard/AT path.
- Trim is untouched: `reel-clip-drag` ignores pointerdown originating inside
  `.trim-handle` or a `select`, so `ReelTrimHandle.svelte` keeps its own capture path.

## Verification

- `frontend/svelte/tests/creative-reel-reorder.test.ts`: gap mapping, post-removal index
  shift, lane clamp, degenerate input, and the delta it produces through the existing
  `moveItem`.
- `frontend/svelte/tests/creative-reel-editor.browser.mjs`: drags the first clip past the
  last one, asserts `.drop-indicator` appears while dragging and clears after, asserts the
  moved clip lands last, then asserts the `<` button still moves it one index left.
- `bunx svelte-check` 0 errors/0 warnings, `bunx vite build` OK, `check-features`,
  `check-architecture`, `check-cycles`, `check-docs`, `check-contrast` all pass.

## Limits

- Reorder is single-clip only; cross-lane movement does not exist in the reel model (there is
  one video lane), unlike v1's multi-lane `onClipDrag`.
- The browser journey runs on Chromium headless only in this environment.
