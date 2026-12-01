# 2026-12-02: accessibility lane, checklist for gesture and drag lanes

Documentation only. No source file changed by this note. It records what the Svelte shell
measures today at `865fde38` (branch `t3/0debde94`) and turns that into the gate every
gesture/drag lane must pass before its change can be called done.

The short version: the shell is in good shape for keyboard and assistive tech in the surfaces
that already ship a keyboard model. The real risk is a gesture lane quietly converting a
`<button>` into a `<div>`, or scoping `touch-action: none` to a scroll container so the page
stops scrolling on touch. Both are prevented by the rules below, not by a code review habit.

## How this was measured

Read-only inspection of `frontend/svelte/src` (202 `*.svelte`, 35 `*.css`). Counts come from
`rg` over that tree; representative lines are cited so a reviewer can re-check one claim
without rerunning every query.

```sh
rg -n 'onpointerdown' frontend/svelte/src --glob '*.svelte'
rg -n 'aria-live' frontend/svelte/src --glob '*.svelte'
rg -n 'prefers-reduced-motion|data-reduced-motion' frontend/svelte/src --glob '*.svelte' --glob '*.css'
rg -n 'touch-action' frontend/svelte/src --glob '*.svelte' --glob '*.css'
rg -n 'role="(main|navigation|dialog|toolbar|menu|menubar|status|alert|slider|tablist)"' frontend/svelte/src
rg -n 'tabindex="[1-9]' frontend/svelte/src --glob '*.svelte'
```

`node scripts/check-contrast.mjs` passes: 36 presets × 2 modes plus `styles.css`, 0 failures
below WCAG AA 4.5:1 in light and dark.

Not verified in this lane, and not claimed: `svelte-check` and the browser suites were not run,
because `frontend/svelte/node_modules` and root `node_modules` are absent in this worktree
(`svelte-kit: command not found`). The a11y warnings baseline is therefore unmeasured here.
Nothing below depends on a tool run for its truth; each item points at source.

## Current state

### Focus order

- One skip link, `WorkspaceRoot.svelte:695` (`href="#main-content"`), and it resolves:
  `main#main-content` with `tabindex="-1"` at `WorkspaceRoot.svelte:846-849`.
- No positive `tabindex` anywhere. 27 `tabindex="-1"`, 12 `tabindex="0"` in 6 files, the `0`s
  concentrated in canvas surfaces (`WorkflowGraphCanvas.svelte` 5, `OrgChartCanvas.svelte` and
  `MemoryGraphCanvas.svelte` 2 each) plus the Control Center slider and two managed-apps panes.
  Correct pattern, no tab-order overrides to undo.
- Tab order is DOM order, and windows render in creation order, `WorkspaceRoot.svelte:642`
  iterating `layout.order`. Focus does not reorder that array; `focusWindow` only raises `z`
  (`window-store.ts:260`). So the visually topmost window is not necessarily the next window in
  Tab order. This is a pre-existing property, not a regression, but a lane that adds a drag
  handle to every window inherits it and must not make it worse by adding more focusables per
  window.
- Tab containment exists in one place only: `LockScreen.svelte:21,38` (`getFocusable` + `Tab`
  wrap). The other 19 of the 20 `aria-modal="true"` occurrences (18 files) move focus on open
  (`AppleSheet.svelte:46`, `CommandPalette.svelte:29`, and siblings) but do not trap `Tab`.

### ARIA roles in the shell

| Role | Count in `lib/shell` | Notes |
|---|---|---|
| `dialog` (`aria-modal`) | 14 | 12 files; one Tab trap (LockScreen) |
| `toolbar` | 2 | window title bar, device switcher |
| `menu` | 9 | `ContextMenu` has the full model (below) |
| `menubar` | 1 | `MacosMenuBar.svelte:214` |
| `status` | 10 | shell-scoped only |
| `alert` | 6 | shell-scoped only |
| `navigation` | 0 | but 10 real `<nav>` elements in the tree plus 2 `role="navigation"` |

Dock and taskbar are native `<nav aria-label="Workspace apps">`
(`MacosDock.svelte:260`, `WindowsTaskbar.svelte:104`, `IosHomeScreen.svelte:503`, plus
`AndroidShell.svelte:446` and `DashboardShell.svelte:214`). Native element first, ARIA only where
the platform element does not exist. Keep it that way.

`ContextMenu.svelte` is the reference implementation of a pointer surface that also has a
keyboard model: `role="menu"`, `ArrowDown`/`ArrowUp`/`Home`/`End`/`Escape`/`Tab`/`Enter` at
`:90-117`, and focus restored to the previous element at `:63,133-134`.

One pre-existing violation of `docs/FRONTEND-CONTRACT.md:178` ("do not claim ARIA menu
semantics without implementing its keyboard model"): `MacosMenuBar.svelte:214` declares
`role="menubar"` with `role="menu"` dropdowns but only handles `Escape` (`:192-198`); no arrow
navigation between items. Do not copy this file as a template for anything.

### Live regions

- 47 `aria-live` attributes, all `polite`, zero `assertive`. 40 files.
- Only 2 are shell-scoped: `NotificationToast.svelte:17` (toast region, with per-toast
  `role="alert"` for error/warn via `roleFor`) and `ShellSettingsApp.svelte:187`.
- 3 `aria-live` attributes have no role on the same element
  (`AgentGroupTranscript.svelte:36`, `TerminalToolbar.svelte:107`, `ReelStagePreview.svelte:98`).
  Acceptable: `polite` alone is a valid live region.
- **Gap:** there is no shell-level announcement for window state. Open, minimize, maximize,
  restore, snap, close, and focus change mutate `layout` and nothing announces it. A pointer
  drag that snaps or minimizes a window is silent to a screen reader today.

### Reduced motion

Two independent gates exist and both are global:

- In-app preference: `:root[data-reduced-motion="true"]` at `styles.css:565-578` sets
  `--dur`/`--durF` to `0s` and forces `transition-duration`/`animation-duration` to `0.01ms`
  with `animation-iteration-count: 1`.
- OS preference: `@media (prefers-reduced-motion: reduce)` at `styles.css:580-582` applies
  `transition: none !important; animation: none !important; scroll-behavior: auto !important`
  to `*`.

Coverage: 8 `prefers-reduced-motion` occurrences across 7 files
(`styles.css`, `WidgetCard.css`, `MacosDock`, `ContextMenu`, `ControlCenter`,
`AppleDeviceSwitcher`, `Monitor`), plus 28 `data-reduced-motion` occurrences across 5 files.
30 files contain motion (77 `animation:`/`transition:` declarations, 5 files with
`@keyframes`). 11 of those 30 carry their own gate; the other 19 rely on the global `*` rule,
which does cover them, so the un-gated files are not a defect. Per-file blocks are defensive
extras, not the guarantee.

JS-driven motion is gated in exactly one place: `MacosDock.svelte:193-205` checks
`prefersReducedMotion()` (media query or the `data-reduced-motion` attribute) before dock
magnification and bounce. Any lane that adds JS-driven motion (rAF tween, inertia, spring) must
add the same check; CSS alone will not stop it.

### Pointer-only affordances and their keyboard parity

11 files carry `onpointerdown` (31 handler lines); 6 handle `onpointercancel` directly and
`WindowFrame` does it through window listeners, so every file but the crop overlay has a cancel
path.

| Surface | Pointer | Keyboard parity | Verdict |
|---|---|---|---|
| `ReelTrimHandle.svelte:57-63,67-79` | drag both edges | real `<button>` (`:67`), `ArrowLeft`/`ArrowRight` step 0.5s (`:57-63`), `touch-action: none` only on the handle (`:84`), 44px on coarse pointers (`:94`) | reference pattern |
| `AppleSlider.svelte:137-157` | pointer forwards position | real `input[type=range]` at `:149` owns semantics and keys | correct by construction |
| `ControlCenter.svelte:426-438` | pointer drag | `role="slider"` + `tabindex="0"` + `aria-valuenow` + `onkeydown` | correct |
| `MemoryGraphCanvas.svelte:82-93,123-149` | pan, wheel zoom, node drag | `role="application"`, arrow-key pan (`:82-93`); node `g` is `role="button" tabindex="0"` with Enter/Space select (`:174-199`); node *positioning* has no key equivalent | acceptable, with a documented limit |
| `WorkflowGraphCanvas.svelte:57,81-85,113-156` | pan, node drag | Enter/Space select and connect on nodes, ports, edges (`:81-85`); `Escape` cancels, `Delete` removes; no key pan, no key move | acceptable, same limit |
| `ImageEditorCropOverlay.svelte:58-76` | drag box, 4 corner handles | handles are `<button>` but have **no** `onkeydown`, so Enter/Space does nothing; the move surface is a `div` with `role="group"` and `onpointerdown` but no `tabindex` and no key handler (`:66-70`); no `touch-action`, no `pointercancel` | **defect** |
| `ImageEditorStage.svelte:198-208` | freehand paint on `<canvas>` | none, canvas is not focusable | documented limit (no numeric alternative for strokes) |
| `WindowFrame.svelte:432,441,489,520,582-588` | title-bar drag, 8 resize handles, hover-only snap menu | resize handles `aria-hidden` and not focusable (`:582-588`); no key move, no key resize; snap menu opens on `pointerenter` only (`:489,520`) | documented limit, and a hover-only affordance |
| `TerminalKeyBar.svelte:51,58-112` | `onpointerdown`/`onmousedown` `preventDefault` at `:51` to keep emulator focus | real `<button>`s, `preventDefault` does not cancel `click`, so `onclick` keys still fire | correct |
| `FilesManager.svelte:137` | drag-and-drop upload | `FilesUploadBar.svelte:44-48` hidden `input[type=file]` with `aria-label` | correct |
| `ReelTimeline.svelte:107` | click ruler to scrub | `input[type=range]` at `:90-100` does the same job | acceptable, `svelte-ignore` is honest |

## Checklist for every gesture and drag lane

Each item names the failure it prevents. A lane that cannot satisfy an item must say so in its
own progress note instead of shipping around it.

### 1. A button stays a button

- Keep the native element that already carried the semantics. A draggable thing that is
  activated by click, Enter, or Space stays `<button>` or `<a>`; adding `onpointerdown` to it
  does not change the tag, does not remove `type="button"`, does not change `onclick`.
- Never introduce a `div`/`span` with `onpointerdown` where a button would do. If a non-element
  surface is genuinely required (canvas, SVG group), it needs an explicit role, `tabindex="0"`,
  and a key handler, exactly like `MemoryGraphCanvas.svelte:172-199`. Baseline for review: 4
  `div`/`span` with `onclick` exist today, 3 are dismiss scrims with `role="presentation"` in
  `AndroidShell.svelte:246,504,569` and 1 is the scrubbing ruler `ReelTimeline.svelte:107`; that
  count must not grow.
- Do not add `role="button"` to something that is already a `<button>`.
- `svelte-ignore a11y_*` is only acceptable when the keyboard model exists and is cited in a
  comment, as `AppleSlider.svelte:133-135` does. Adding one to silence a warning for a
  pointer-only control is a regression, not a fix.

Proof: `rg -c 'svelte-ignore a11y' frontend/svelte/src` must not rise (13 files, 15 directives
today), and `bun run check:features` must pass.

### 2. The gesture adds, it does not replace

- Pointer drag must be additive to an existing activation path, never the only path to the
  outcome. Keep `onclick` and keep the keyboard handler.
- Every new drag outcome needs a discrete, key-reachable equivalent: arrow keys on the handle
  (`ReelTrimHandle`), a range input (`AppleSlider`), or a button that performs the same commit.
- If a drag produces a value (duration, position, width, order), that value must also be
  settable from a form control or a key step. `ImageEditorCropOverlay.svelte:72-75` fails this
  today: its handles are buttons that do nothing when focused.
- Minimum press target on coarse pointers is 44px, as `ReelTrimHandle.svelte:94` does.

### 3. `touch-action` must not steal page scroll

- Scope it to the handle, not the scroll container. `touch-action: none` on 8 surfaces today:
  `ReelTrimHandle.svelte:84`, `ImageEditorStage.svelte:240`,
  `WorkflowGraphCanvas.svelte:177`, `MemoryGraphCanvas.css:2`, `WindowFrame.svelte:685`,
  `WindowFrame.svelte:1105`, `ControlCenter.svelte:712`, `AppleSlider.css:38`. Each one sits on
  the interactive surface itself.
- A horizontal-only drag inside a vertically scrolling page uses
  `touch-action: pan-y`, or `pan-y pinch-zoom`. Never `touch-action: none` on a container whose
  vertical overflow the user needs. There is currently zero `touch-action: pan-y` in the tree,
  so any lane introducing a horizontally draggable row inside a scroll area is the first to
  need it.
- Never put `touch-action: none` on `body`, `.workspace`, `.window-area`, or a list that
  scrolls.
- Any pointer surface that holds capture must release on `pointerup`, `pointercancel`, and
  `lostpointercapture`. 6 of 11 pointer files handle `onpointercancel` directly; `WindowFrame`
  releases through window-level `pointercancel` listeners (`:263-265`, `:362-364`) instead, which
  is also fine. `ImageEditorCropOverlay.svelte` is the one that takes capture at `:32` and
  releases nothing on cancel.
- Scroll containers that already own their scroll keep `overscroll-behavior: contain`
  (`files-chrome.css:262,313`, `SettingsApp.css:188,358`, `TerminalPane.css:24`). Do not add a
  drag surface that defeats it.

### 4. Reduced motion is respected

- CSS transitions and animations are covered by the global gates
  (`styles.css:565-578`, `styles.css:580-582`). A new animation needs no new media query, and
  adding one is fine as a defensive extra.
- JS-driven motion is **not** covered. Any rAF tween, spring, inertia, or snap animation must
  call the same check as `MacosDock.svelte:193-198`: media query
  `(prefers-reduced-motion: reduce)` **or** `document.documentElement.dataset.reducedMotion ===
  "true"`. Check both, because the in-app toggle writes the attribute and does not change the
  media query.
- Reduced motion means the end state is reached immediately, not that the gesture stops
  working. Drag still commits; it just does not animate on the way.

### 5. State changes are announced

- Any drag that changes persistent or shared state (reorder, resize, trim, snap, minimize,
  maximize, close) needs an announcement. Use a `role="status"` element with `aria-live="polite"`
  and change its text; do not move focus, and do not reuse `NotificationToast.svelte:17` for
  chatty per-pixel updates.
- Announce the settled value, not every pointer move. One message per commit.
- Use `role="alert"` only for failure. The existing 47 live regions are all `polite` and none
  are `assertive`; keep that ratio.
- The current shell has no window-state live region, so a lane whose gesture opens, closes,
  snaps, or minimizes a window is responsible for adding the announcement or naming it as an
  explicit gap. Visual-only feedback (the window moved) is not an announcement.
- Pointer position is never announced. If a value changes continuously, expose it as the value
  of the real control (`aria-valuenow`, as `ControlCenter.svelte:432` does) instead of spamming
  a live region.

### 6. Do not regress what already passes

- Keep the single skip link and the `main#main-content` target
  (`WorkspaceRoot.svelte:695,846-849`).
- Keep zero positive `tabindex`.
- Keep the global `:focus-visible` rule (`styles.css:399`) reachable: a drag surface must still
  show a focus ring, or the lane must state why it is not focusable at all.
- Keep `inert` scoping for locked state (`WorkspaceRoot.svelte:707`). A modal drag layer must
  not leave the region behind it focusable.
- `node scripts/check-contrast.mjs` must still pass. A drag affordance that is only signalled by
  a colour change fails the "status must not depend only on colour" clause of
  `docs/FRONTEND-CONTRACT.md:205-206`; add a shape, outline, or label change.

## Required evidence in a gesture lane's progress note

1. The exact source lines added, with tag, role, `tabindex`, and key handler for each new
   surface.
2. One keyboard journey that reaches the same outcome as the drag, with the key sequence.
3. The `touch-action` value chosen and why it cannot block page scroll on that element.
4. Whether motion is CSS or JS, and for JS the reduced-motion check that gates it.
5. The announcement added, or an explicit statement that none is needed and why.
6. The before and after of `rg -c 'svelte-ignore a11y' frontend/svelte/src` (13 files, 15
   directives today) and of `role="button"` on non-native elements (8 today, all SVG `g`/`rect`/
   `circle` inside `MemoryGraphCanvas`, `OrgChartCanvas`, `WorkflowGraphCanvas`), so reviewers
   see no new suppression and no new fake button.
7. `bun run check:features` result, and `node scripts/check-contrast.mjs` result.

A lane whose drag lands without these is not ready, even if the drag feels correct with a
mouse.

## Pre-existing gaps recorded, not fixed here

This lane does not touch source. Three things it found that a gesture lane should not inherit
silently:

1. `ImageEditorCropOverlay.svelte`: crop handles are `<button>` with no key handler, the move
   surface is a `div` with `role="group"` and `onpointerdown` but no `tabindex`, there is no
   `touch-action`, and `setPointerCapture` at `:32` is never released on cancel. A drag lane
   that copies this file as a template copies all four problems.
2. `MacosMenuBar.svelte:214`: `role="menubar"` with `role="menu"` dropdowns and only `Escape`
   wired (`:192-198`), which the frontend contract forbids at `:178`. `ContextMenu.svelte` is
   the model to follow instead.
3. Window state changes are never announced. `WorkspaceRoot.svelte` has no live region, so any
   lane whose gesture opens, closes, snaps, minimizes, maximizes, or restores a window is the
   one that has to add it.

Two accepted limits that stay limits, because a key equivalent would be inventing an interface
nobody asked for: freehand paint on the image canvas (`ImageEditorStage.svelte:198-208`) and
window move/resize by pointer (`WindowFrame.svelte:582-588`). Both are pointer-only by design;
the rule for them is that they must stay additive and must not block a keyboard path to the
same end state where one already exists. Where one exists it is narrow: layer order has
keyboard buttons (`ImageEditorLayers.svelte:94-104`, move up/down) and snap has the window
context menu (`WorkspaceRoot.svelte:456-457`), but layer x/y position and freehand strokes have
no numeric input at all today. Do not cite "the inspector covers it" as true for position; it
does not.

Note that the window context menu trigger itself is pointer-only: it opens from
`oncontextmenu` on the title bar (`WindowFrame.svelte:372-377,443`), and `win-bar` is
`tabindex="-1"`, so `Shift+F10` has nothing focused to fire on. The menu's internal keyboard
model (`ContextMenu.svelte:90-117`) is correct once open. A lane that adds a keyboard or
long-press way to open that menu gets snap and window actions on the keyboard for free; that is
the cheapest accessibility win available in this area and nobody has taken it yet.
