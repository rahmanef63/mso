# 2026-12-08 Windows Files Explorer fills its window body and owns its scroll

Local commit on `fix/windows-files-edge-containment`, branched from the integration HEAD
`9cb2b92a`. Not pushed.

## Symptom

Commit `adb67203` added `files` to `EDGE_APPS`, so every shell renders Files with
`.win-body { padding: 0 }`. macOS Finder already bounded its flex layout to the window body,
but the Windows Explorer variant stayed a content-sized grid. Measured at 1280x800 against
a synthetic owner session:

| Case | `.files-shell` height | `.win-body` height | Status bar bottom | `.win-body` scroll |
|---|---|---|---|---|
| Empty directory | 478.4px | 601px | 568.4px (130.6px blank window body below) | 601 / 601 |
| 40 entries | 2185.3px | 601px | 2275.3px (out of the window) | 2185 / 601 |

With 40 entries `.files-main` had `scrollHeight = clientHeight = 1897` (no scroll of its
own), the command bar scrolled away with the list, and the window body owned the only
scrollbar. That is not edge-to-edge file management.

## Fix

`frontend/svelte/src/lib/files/files-chrome.css`, Explorer variant only:

- `.files-shell.is-explorer` is a bounded flex column: `height: 100%`, `min-height: 0`,
  `overflow: hidden`.
- Every direct child except `.files-body` is `flex: 0 0 auto`, so the toolbar, command bar,
  ops bar, sort bar and status bar stay pinned.
- `.files-body.has-sidebar` gets `flex: 1 1 auto`, `min-height: 0`,
  `grid-template-rows: minmax(0, 1fr)` and `align-items: stretch`. The `.has-sidebar` form is
  required because the shared `.files-shell .files-body.has-sidebar` rule later in the file
  sets `align-items: start` with matching specificity.
- `.files-main` is the single vertical scroll owner (`overflow-y: auto`,
  `overscroll-behavior: contain`, `align-self: stretch`, `align-content: start`).
- The Quick access sidebar scrolls inside itself instead of stretching the row.

Finder, iOS and Android variants are untouched: every new selector carries `.is-explorer`
and no other shell's layout depends on a shared rule that changed.

## Measured after (Chromium 1280x800, synthetic owner session)

| Case | `.files-shell` height | Status bar bottom | `.files-main` scroll | `.win-body` scroll | Document |
|---|---|---|---|---|---|
| Empty directory | 601px (body 601px) | 691px, 8px inset | 312 / 312, no overflow | 601 / 601 | 1280x800, no overflow |
| 40 entries | 601px (body 601px) | 691px, 8px inset | 1897 / 312 | 601 / 601 | 1280x800, no overflow |

The command bar stays at 106..152 inside a body spanning 98..699. Scrolling the entry list
to the bottom leaves the status bar visible at the bottom of the window.

## Regression guard

`frontend/svelte/tests/window-shell-files-windows.browser.mjs` is self-contained: it starts
its own fixture backend (owner session plus an empty and a 40-entry `/api/v1/fs/list`) and
its own vite preview, mounts the Windows shell at 1280x800, and prints one PASS/FAIL line
per assertion. It checks shell/body containment, status bar position and visibility, command
bar containment, the single scroll owner, window body scroll, document overflow, and the
status bar after scrolling to the bottom.

Against the pre-fix build the file reports 9/15 assertions passed and exits 1; with the fix
it reports 15/15 and exits 0.

## Limitations

- Chromium only; no real Windows machine or WebView2 run.
- 40 entries is a sample; 200+ entries switch `FilesListView` to its virtual window, which
  was not re-measured.
- The Preview pane was not opened in this measurement, so the two-column `has-preview`
  layout shares the same scroller but its internal height was not verified.
- Finder, iOS and Android were not edited. The existing `window-shell-regressions.browser.mjs`
  Finder assertion still passes (9/9), and iOS/Android keep their own shells.
