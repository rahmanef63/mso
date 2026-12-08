# Files redesign and Atlas-inspired workspace features

## Problem

The MSO Files surface stacked several bordered toolbars (Finder header, permanent host
search/transfer panel, sort bar, and nested rounded panes), leaving limited vertical space
for entries and monochrome file cards. At the same time, power-user file workflows (multi-tab
navigation, back/forward history, split-pane transfer, Drop Zone shelf, batch rename,
undo/redo, and keyboard-first quick jump) were missing.

## Change

Clean-room implementation on top of MSO's existing Svelte 5 + `/api/v1/fs/*` contract:

- **Apple-OS-Shell visual parity (`files-atlas.css`, `FilesChromeHeader.svelte`,
  `FilesChromeParts.svelte`, `FilesGridView.svelte`, `FilesListView.svelte`,
  `files-icon-theme.ts`):**
  - Full-bleed edge-to-edge Finder shell with unified 44px toolbar, frosted glass sidebar
    (`Search`, `Favourites`, `Workspace`, `Locations`), sky-blue folders (`#57b3ff`),
    folded-corner document cards with color-coded format pills, and gradient media tiles
    (preserving `origin/main` grid virtualization and thumbnail fallback).
  - Progressive disclosure: `<FilesOpsPanel>` opens on demand from the toolbar instead of
    permanently consuming vertical height; row/cell controls appear on hover, focus, or
    selection; mobile iOS/Android shells keep a single clean top bar and search pill with
    power tools tucked into the Actions sheet.
- **Atlas-inspired power workflows (`files-workspace-state.ts`, `files-shelf.ts`,
  `files-batch-rename.ts`, `files-undo.ts`, `files-shortcuts.ts`, `files-atlas-ops.ts`,
  `files-atlas-actions.ts`, `files-atlas-keys.ts`):**
  - Multi-tab workspace with closed-tab reopen (`Alt+Shift+T`), per-tab back/forward history
    (`Alt+Left`/`Alt+Right`), and exact-window persistence (`window-feature-state`).
  - Edge-to-edge Split Pane (`Ctrl+Shift+S`, `F6`) with direct cross-pane Move/Copy/Park.
  - Floating Drop Zone Shelf dock for parking files across folders/tabs before Move/Copy.
  - Floating Batch Rename modal (Find & Replace, Prefix, Suffix, Numbering) with live
    conflict/invalid validation and cycle-safe temporary step ordering.
  - Undo/Redo (`Ctrl+Z` / `Ctrl+Shift+Z`) for reversible rename and move operations.
  - Spotlight-style Quick Folder Jump (`Ctrl+K`) with fuzzy ranking and optional host search.

## Verification

- Unit tests: `frontend/svelte/tests/files-atlas-features.test.ts` and
  `frontend/svelte/tests/files-atlas-ops.test.ts`, plus full Svelte and root suites.
- Gates: `bun run pr:local` and `bun run pr:security` run on the committed PR SHA, plus
  Chromium visual QA across desktop dark, desktop light, and mobile dark (`390x844`).

## Limits

- Permanent `/api/v1/fs/delete` is intentionally excluded from Undo/Redo because MSO has no
  server-side recycle bin.
- Backend search remains unchanged (deferred to follow-up work).
