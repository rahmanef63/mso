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

## Aspect-ratio evidence (2026-12-08, laptop and phone shapes)

The earlier captures used square-ish windows (768x800, 900x800). They are the right widths
for the bug, but they are not device shapes, so the delivered images read as crops rather
than a laptop or a phone. The captures below use real ratios, synthetic owner session only,
one Playwright context per shape, all against build `d69c442d`:

| Shape | Shell | Theme | Widgets | Icons | Columns | Overlaps | PNG |
|---|---|---|---|---|---|---|---|
| 1920x1080 (16:9 laptop) | macOS | light | on | 21 | 6 | 0 | `laptop-1920x1080-macos-light.png` |
| 1366x768 (16:9 laptop) | macOS | dark | on | 21 | 6 | 0 | `laptop-1366x768-macos-dark.png` |
| 1280x800 (16:10 laptop) | macOS | light | off | 21 | 6 | 0 | `laptop-1280x800-macos-light-widgetsoff.png` |
| 1440x900 (16:10 laptop) | Windows | light | on | 21 | 12 | 0 | `laptop-1440x900-windows-light.png` |
| 1366x768 (16:9 laptop) | Windows | dark | off | 21 | 14 | 0 | `laptop-1366x768-windows-dark-widgetsoff.png` |
| 390x844 (19.5:9 phone) | iOS | light | on | 0 | 0 | 0 | `phone-390x844-ios-light.png` |
| 393x852 (19.5:9 phone) | iOS | dark | on | 0 | 0 | 0 | `phone-393x852-ios-dark.png` |
| 375x667 (16:9 phone, SE) | iOS | light | on | 0 | 0 | 0 | `phone-375x667-ios-light.png` |
| 360x800 (20:9 phone) | Android | light | on | 0 | 0 | 0 | `phone-360x800-android-light.png` |
| 390x844 (19.5:9 phone) | Android | dark | on | 0 | 0 | 0 | `phone-390x844-android-dark.png` |

Phone shells render neither `.desktop-icon-cell` nor the desktop widget layer, so the icon
and card counters are 0 there by construction; the assertion that matters on a phone is no
horizontal overflow and a rendered home surface, which the captures show.

The regression sweep in `tests/first-open-window.browser.mjs` was retargeted to device
shapes as well: 768x1024 and 1024x768 (tablet), 1366x768 (16:9 laptop), 1440x900 (16:10
laptop), with the 1280x800 and 390x844 cases already asserted elsewhere in the journey.

Artifacts: `/tmp/opencode/qa-aspect/`, curated copy under
`/home/antinrml/.cache/mso-qa-20261208/aspect/`.
