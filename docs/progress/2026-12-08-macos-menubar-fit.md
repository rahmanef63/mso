# 2026-12-08 macOS menu bar fits instead of overlapping

Local commit on `fix/windows-widget-icon-overlap` (stacked on #468). Not pushed: the branch
already has a draft PR and this slice was not requested as a new push.

## Symptom

At 768 and 1024 the trailing macOS menus painted over the right-hand status cluster:

| Width | Overlapping triggers | Overlap |
|---|---|---|
| 768x1024 | Window, Help | 42px, 47px |
| 1024x768 | Help | 37px |

`frontend/svelte/src/lib/shell/MacosMenuBar.svelte` lays the bar out as
`display:flex; justify-content:space-between` with `.menubar-left { min-width: 0 }`. The
container may shrink, its children may not, so the left list overflowed its box and drew on
top of the status cluster. The cluster itself is wide (752px at 1024: telemetry 206, AI 42,
shell select 89, icons, battery 61, sign-out 62, clock 119) and its content changes with the
metrics text, so a fixed media-query threshold cannot be correct.

## Fix

Adaptive, measured, no magic breakpoints:

- `fitMenus(bar)` sums the widths of every left menu group and every status child, adds the
  gaps, compares against the bar width, and hides candidates in value order
  `telemetry → shell select → help → window → view → edit → file → app title` until it fits.
- A hidden part is `position: absolute; visibility: hidden` rather than `display: none`, so
  its real width is still measurable and the next frame reaches the same verdict (no flicker).
- Widths of laid-out parts are cached, because an absolutely positioned part can report a
  slightly different shrink-to-fit width than the same part in flow.
- A `ResizeObserver` on the bar and on the cluster re-runs the fit when the window or the
  metric text changes. 24px of slack absorbs a changing digit.
- `data-menu` / `data-status` attributes mark the groups and the two droppable status items;
  the chosen state is published as `data-menu-fit` for tests and diagnostics.

Status extras drop before menus, which is the macOS convention: the telemetry readout is
already on the System Monitor card, while the menus are navigation.

## Measured after (Chromium, synthetic owner session)

Collision sweep, width from 700 to 1440 in 13 steps, height 800:

| Width | Menus kept | Collisions | Telemetry |
|---|---|---|---|
| 700 | brand, Desktop, File, Edit, View | 0 | hidden |
| 768 | + Window, Help | 0 | hidden |
| 820–1100 | all 7 | 0 | hidden |
| 1150–1440 | all 7 | 0 | shown |

`data-menu-fit` at 1024x768 reports `needed 890, available 1000, hidden ["telemetry"]`.

Windows and iOS are untouched: the component is macOS-only, and the widget/device slices
keep their own assertions (23 → 26 PASS in the same journey, plus `test:browser` 46 PASS).

## Regression guard

`tests/first-open-window.browser.mjs` now measures the real bar at 768x1024, 1024x768 and
1440x900: no visible menu may cross the status cluster's left edge, no horizontal overflow,
at least four menus stay reachable, the wide bar keeps all seven plus telemetry, and the
narrow bar drops telemetry before menus. `measureMenubar` lives in `tests/_window-geometry.mjs`
so both files stay under the 220-line ratchet.

Parent `MacosMenuBar.svelte` fails with `768 menu items overlap the status cluster: Window,Help`;
this change passes all three widths.

## Limitations

- Chromium only.
- Menus are hidden, not folded into an overflow menu, so Window/View/Help commands are
  unreachable from the bar on a narrow screen. Keyboard shortcuts and the app surfaces still
  work; a "More" menu would be the next step if that matters.
- The shell select is the second thing dropped, so switching shells needs Control Center or
  Settings below roughly 1100px.
- Fitting runs on the client; the first paint can show the untrimmed bar for one frame.
- No push, deploy, restart or merge; live cockpit untouched.
