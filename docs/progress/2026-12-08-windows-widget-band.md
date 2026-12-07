# 2026-12-08 Windows desktop widget band

Branch `fix/windows-widget-icon-overlap`, derived from the macOS widget slice
(`a8badc01`), worktree `~/.cache/mso-worktrees/mso-device-first-open`.

## Symptom

On the Windows desktop shell the widget stack covered the top-right of the icon grid and
the right half of the System Monitor card. Measured as intersecting rects on the synthetic
fixture, before this change: 12 / 12 / 10 / 6 icon-card overlaps at 768 / 900 / 1024 / 1440.

The macOS slices left Windows untouched on purpose, so these numbers were identical before
and after them.

## Windows shell design read

`frontend/svelte/src/lib/shell/os-chrome.css` gives Windows no backdrop-specific rules: it
uses the generic `.desktop-backdrop-layer`, the icon grid is left-aligned and full width,
and the monitor card is left-aligned with `max-width: 44rem`. The widget stack is the same
absolutely positioned right column every desktop shell shares.

So the macOS answer (relocate the stack under the icons) does not fit: Windows icons already
start top-left and read as a grid of rows, and moving the stack would change that shape. The
Windows 11 idiom keeps desktop icons on the left and widgets pinned to the right edge, so the
shell only needs to stop the two left-hand blocks from growing into the right band.

## Fix

```css
.workspace[data-chrome="windows"] .desktop-backdrop-layer:has(.desktop-widget-layer .widget-card) .desktop-icons,
.workspace[data-chrome="windows"] .desktop-backdrop-layer:has(.desktop-widget-layer .widget-card) .desktop-top-widgets {
  max-width: calc(100% - 18.75rem);
}
```

The band is claimed only while a widget card renders, so widgets-off keeps the original full
width. No widget state, storage key, preserved v1 `positions` or migration path was touched;
`tests/widget-*.test.ts` is 29/29.

## Measured after

Icon-card intersections are 0 at every width, with and without widgets. Icon columns:

| Width | widgets on | widgets off | band |
|---|---|---|---|
| 768 | 4 (428px) | 8 (728px) | 300px / 0 |
| 900 | 6 (560px) | 9 (860px) | 300px / 0 |
| 1024 | 7 (684px) | 11 (984px) | 300px / 0 |
| 1440 | 12 (1100px) | 15 (1400px) | 300px / 0 |

The monitor card is capped by the same rule, which removes the card-on-card overlap at 768
where the 44rem monitor ran under the CPU widget.

macOS geometry is unchanged by this branch (768: 8 columns, stack under the icons; 900: 4;
1024: 6; 1440: 6 with the 300px band).

## Regression guard

`tests/first-open-window.browser.mjs` now runs the shared sweep in `tests/_window-geometry.mjs`
for both desktop shells at 768/900/1024/1440, widgets on and off. It asserts zero icon-card and
zero monitor-card intersections, no horizontal overflow, at least three icon columns while
cards render, and no leftover band when widgets are off. On the parent CSS the run fails at
`windows 768 widgets:true` with six areas (`1002,2490,1771,4403,1771,4403,3410,82,6029,145,6029,145`).

## Limitations

- Chromium only; `:has()` baseline (Chromium 105+, Safari 15.4+, Firefox 121+).
- Windows is checked at 768 and up, matching the reported breakpoints; 641–767 keeps the
  pre-existing geometry and is not asserted here.
- At 768 windows the monitor card narrows to 428px and its metrics wrap onto more lines.
  Legible in the captures, but not pixel-tuned.
- No Windows-specific menu/taskbar changes; unrelated defects stay out of this slice.
