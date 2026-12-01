# 2026-12-02: Image editor layer rows drag to reorder (R4)

## What was wrong

v1 `image-editor/components/panels/layers-panel.tsx:58` reordered by drag (`draggable` +
`onDragStart` -> `ed.reorder(dragIdx, to)`). The Svelte 5 rewrite in
`frontend/svelte/src/lib/creative/ImageEditorLayers.svelte` shipped with no drag handler, so a
pointer-only user could reorder layers only through the per-row `Up` / `Down` buttons. That
regressed the R4 parity check in `docs/PRD.md`'s parity table.

## Change

- `image-editor-ops.ts` gains three pure helpers: `dropInsertIndex` (pointer Y -> insertion slot
  between rows), `dragDropDestination` (insertion slot -> final display index after the dragged
  row is removed), `layerDropClass` (which single row class a drag state produces), plus
  `moveLayerToDisplayIndex` / `reorderDocumentLayers` for the reverse-of-document-order mapping
  the panel renders in. Document order stays the canvas z-order, so a reorder is visible on the
  stage immediately, with no second source of truth.
- `ImageEditorLayers.svelte` adds a per-row `.drag-grip` button with pointer capture
  (`pointerdown/move/up/cancel`), a drop line (`drop-before` / `drop-after`) and a dimmed source
  row. The grip also maps Arrow Up / Arrow Down to the existing callbacks.
- `ImageEditorInspector.svelte` and `ImageEditorApp.svelte` pass a new `onReorder(from, to)`
  prop; `image-editor-controller.svelte.ts` accepts it as `reorderLayers`, which commits through
  the same history path as `moveUp` / `moveDown` and skips a no-op commit when the drop does not
  move anything.
- `Up` / `Down` buttons are untouched, so keyboard and assistive-tech users keep a discrete
  target that does not depend on pointer geometry.

## Verification

Local, Node 22.23.5 on this WSL host:

```sh
cd frontend/svelte && bun run check              # svelte-check 0 errors 0 warnings
cd frontend/svelte && node --experimental-strip-types --test tests/creative-image-layer-reorder.test.ts
cd frontend/svelte && bun run build              # static build to frontend/svelte/build
cd frontend/svelte && node tests/creative-image-editor.browser.mjs   # PASS
node scripts/check-architecture.mjs              # healthy within ratchets
node scripts/check-features.mjs                  # healthy within ratchets
node scripts/check-contrast.mjs                  # light and dark 0 failures
node scripts/gen-changelog.mjs --check           # deferred on PR branch, as designed
```

The browser journey now paints a stroke, drags the bottom row's grip above the top row, asserts
exactly one drop indicator mid-drag, asserts the row order changed, asserts the canvas
`toDataURL()` changed (z-order followed the list), and asserts the `Move ... up` buttons still
exist.

## Remaining

- `node --experimental-strip-types --test tests/*.test.ts` reports two failures in
  `runCutoverDrill` / the `cutover-drill.mjs` CLI test. Both fail identically on the unmodified
  tree, so they are pre-existing and unrelated to this change.
- Drag reorder is pointer-only, like v1. Touch and pen work through the same pointer events, but
  no mobile gesture journey was added to the browser suite.
