# Phone shells in landscape

Three defects found in the 2026-12-25 shell audit, all on phones.

| Symptom | Cause | Change |
|---|---|---|
| Rotating a phone swapped it to the macOS desktop | Auto compared only the viewport width with 640px | `isPhoneScreen` keeps a phone on the mobile surface in any orientation |
| Pinned iOS in landscape showed two empty panes | 844px wide counted as an iPad, whose split needs height | Phones never get the split or the hardware bezel; the split also needs 600px of height |
| Close was cut off in the command palette, and hidden at 320px | The dialog grid column grew with its content | The column is `minmax(0, 1fr)` |

This reverses the earlier rule that a landscape phone used `prefs.desktop`. A phone is a coarse
pointer with a shorter **screen** side of at most 500px. The screen is measured, not the viewport,
because a software keyboard or split view would otherwise turn a tablet into a phone while typing.
Tablets and unfolded foldables keep the desktop shell in Auto. A pinned shell still wins.

The iOS home rows no longer shrink, so a short screen scrolls instead of crushing the monitor widget.

Guard: `frontend/svelte/tests/shell-phone-landscape.browser.mjs`, part of `test:browser`.
Chromium emulation only; not checked on a physical phone or in Safari.
