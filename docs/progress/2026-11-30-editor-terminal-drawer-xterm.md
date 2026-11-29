# 2026-11-30 — Editor terminal drawer still styled the pane #409 deleted

## What was broken

`#390` landed the editor's integrated terminal as a bottom drawer around the terminal
slice's PTY pane. `#409` then replaced that pane's text prompt with xterm: `TerminalPrompt.svelte`
and `TerminalOutput.svelte` were deleted, `.input-row` and `.term-output` stopped existing, and
`TerminalPane.svelte` now renders a single `.xterm-host` box. Nothing reopened the editor drawer.

Two things broke silently:

| Symptom | Cause |
|---|---|
| Touch users cannot type into the editor terminal | the drawer still had `.term-body :global(.keybar) { display: none; }`. With no text prompt left, the keybar is the only way to send Enter, Ctrl-C or Escape into the PTY, and it is the only input on a coarse pointer. |
| The drawer sized a dead box | `:global(.term-output) { min-height: 2.25rem; }` targeted a component that no longer ships, so that height went nowhere and the real input surface got no rule. |
| The multi-window journey asserted a dead selector | `tests/_os-matrix-shells.mjs` measured `.input-row` as "the prompt". It is `null` now, which the assertion read as clipped. |

The journey is not in `ci.yml`, so CI stayed green on a drawer whose only input was hidden.

## Change

- `frontend/svelte/src/lib/editor/EditorTerminalDrawer.svelte` — keep the keybar (it hides
  itself above 900px on a fine pointer), size `.xterm-host` instead of the removed
  `.term-output`, drop the stale `.stage` floor from 2.5rem to the xterm box's real need.
  `.pane-head` stays hidden because the drawer head already carries status and Close.
- `frontend/svelte/tests/_os-matrix-shells.mjs` — the drawer assertions now measure
  `.xterm-host` and require it to be inside the drawer with at least 24px of height, at both
  1440x900 and 1280x620.
- `frontend/svelte/tests/editor-refactor.test.ts` — new guard pinning the drawer to the pane
  that ships: it must size `.xterm-host`, must not hide `.keybar`, and must not reference the
  removed `.term-output`. This fails on the pre-fix drawer (verified red then green).

## Verification

```sh
cd frontend/svelte && node --experimental-strip-types --test \
  tests/editor-refactor.test.ts tests/editor-docs.test.ts tests/terminal*.test.ts
# 32 tests, 32 pass (14 editor + 18 terminal), exit 0

cd frontend/svelte && ./node_modules/.bin/svelte-check --tsconfig ./tsconfig.json
# 0 errors, 0 warnings, exit 0

cd frontend/svelte && ./node_modules/.bin/vite build          # exit 0, writes build/
cd frontend/svelte && node tests/browser.mjs                  # 33/33 slices, exit 0 (the CI gate)

node scripts/check-architecture.mjs                           # healthy within ratchets
node scripts/check-features.mjs                               # healthy within ratchets
node scripts/check-proxy-parity.mjs                           # both allowlists describe the same surface
node scripts/check-contrast.mjs                               # 0 WCAG AA failures, both themes
node scripts/check-docs.mjs                                   # docs current
```

`node tests/os-shell-matrix.mjs` still reports failures on this host that predate this change:
the vite-preview fixture answers no `/api/sw.js`, so every shell logs a 404 for the layout's
service-worker registration, and Android/iOS shell waits time out on `.workspace` and
`[data-settings-variant="ios-stack"]`. The multi-window editor drawer assertions themselves now
pass at both viewports. WebKit is blocked on this host (`libicudata.so.78` missing).

## Remaining

- The `/sw.js` 404 in `_os-matrix-servers.mjs` is an unrelated fixture gap; the real backend
  rewrites `/sw.js` to `/api/sw` in `lib/http/router.ts`, which `vite preview` does not do.
- `os-shell-matrix.mjs` is not wired into `ci.yml`, which is why this drawer regression could
  land green.
