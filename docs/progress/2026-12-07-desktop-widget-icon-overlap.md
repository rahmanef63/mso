# 2026-12-07 desktop widget stack overlapping the icon grid

Branch `fix/desktop-widget-icon-overlap`, worktree
`~/.cache/mso-worktrees/mso-device-first-open`, based on the device first-open slice
(`d9b5e7ee`).

## Symptom

At 1280 the desktop widget column (CPU, Memory, Storage) painted on top of the right-hand
desktop icon columns. Icons behind the cards were unreadable and unclickable: Docs &
Chains, Workflows, Organization, Managed Apps, Packages, Settings, App Store, Store,
Infrastructure, Integrations, Channels.

## Measurement

Playwright Chromium on the release fixture, synthetic first-open (default widget set,
throwaway state dir). Overlap = intersecting icon cell and widget card rects.

| Viewport | Icons | Cards | Intersections | Total overlap area |
|---|---|---|---|---|
| 1280 light | 21 | 3 | 12 | 46,856 px² |
| 1280 dark | 21 | 3 | 12 | 46,856 px² |
| 390 light | 0 | 0 | 0 | 0 (iOS shell renders neither in this layer) |

## Cause

`os-chrome.css` places the icon grid right-aligned in the backdrop's second column
(`justify-self: end; max-width: 34rem`) and paints the widget stack as an absolutely
positioned column at `right: 0.75rem` with `width: min(288px, …)`. Both claim the same
right edge, so the stack covered the grid.

## Fix

One rule in the macOS desktop block, scoped to the case that actually renders cards:

```css
.workspace[data-chrome="macos"] .desktop-backdrop-layer:has(.desktop-widget-layer .widget-card) .desktop-icons {
  max-width: min(34rem, calc(100% - 18.75rem));
  margin-right: 18.75rem;
}
```

The band is reserved only while a widget card exists, so a desktop with widgets off keeps
the icons flush right. No widget state, registry key, stored `positions`, on/off flag or
migration path was changed: `tests/widget-*.test.ts` still passes 29/29, including the two
position-preservation suites and the legacy-flag migration suite.

## After

| Viewport | Intersections | Notes |
|---|---|---|
| 1280 light | 0 | 21 icons in 5 columns left of the band, none clipped, no horizontal overflow |
| 1280 dark | 0 | same geometry |
| 390 light | 0 | unchanged iOS layout, no overflow |

Artifacts (synthetic, `/tmp/opencode/qa-widget-overlap/`):

- `before-1280.png`, `before-1280-dark.png`, `before-390.png`
- `after-1280.png`, `after-1280-dark.png`, `after-390.png`

## Regression guard

`frontend/svelte/tests/first-open-window.browser.mjs` now asserts real rect intersections
between `.desktop-icon-cell` and `.desktop-widget-layer .widget-card`, and that both sides
actually render. Same test, parent CSS: fails with the exact 12 areas; this branch: passes
with 21 icons and 3 cards.

## Gates

`svelte-check` 0 errors / 0 warnings, `check-features`, `check-architecture`,
`check-contrast` light and dark, `check-docs` all pass. `check-features` ratchets unchanged.

## Limitations

- Browsers without `:has()` keep the old geometry (Chromium 105+, Safari 15.4+, Firefox 121+
  all have it).
- Between 896 and ~1024 px the reserved band leaves the icon grid narrow (2 columns), which
  wraps rather than overlaps. Not tuned further because the report was 1280.
- The restore chip that appears when every widget is off still sits in the band without
  reserving it; it is small and does not cover an icon at 1280, but that case is not
  asserted.
- Verified in Chromium only; no WebKit or Firefox run for this slice.
