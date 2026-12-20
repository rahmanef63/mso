# Fixed style values in feature modules are ratcheted

A UI audit across the five shells found that most apps switch corner radius and
control height with the shell, but Integrations, Image Editor, Files and Settings
keep values that look the same in every shell. Feature modules hold 334 fixed
corner radii and 103 `px` font sizes that ignore the per-shell tokens in
`shell/feature-surface.css`.

`scripts/check-features.mjs` now counts both per feature module, leaving out the
`shell` module, pills (999px), circles (50%) and resets. The ceilings in
`feature.boundaries.json` equal today's counts, so new fixed values fail the gate
and each migration lowers the ceiling.

`DESIGN.md`, `docs/FRONTEND-CONTRACT.md` and `docs/UI-UX-FOUNDATION.md` now match
the code: 13 edge-to-edge apps, 11 Settings sections, the per-shell radius and
feature tokens, the `rawLocalStorageSlices` ceiling of 2, and the window-state
adopters.

## Verification

Run `node scripts/check-features.mjs` and
`npx vitest run scripts/check-features.test.ts`. No UI file changes in this PR.
