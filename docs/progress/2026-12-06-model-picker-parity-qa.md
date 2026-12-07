# Model picker parity QA handover (2026-12-06)

Scope: v1→v2 parity QA for the Alfa Assistant model picker, locally on an
isolated candidate. This is **not** a completed migration, and it makes no
deploy or rollback claim. Base is `origin/main` = `06c6e880`.

## Candidate commits

- `ceb22cdf` media viewer format parity (from the audit branch)
- `22361a3c` route honours `body.model` (`lib/ai/model-binding.ts`)
- `097febe2` saved model survives a catalog refresh
- `eb9a09cf` bare id that two providers expose stays unresolved
- `6f30fc37` catalog error clears after a successful retry
- `05bf0a99` durable picker fixture under `tests/`
- this commit: opt-in `test:model-picker` command

## Behaviour locked by tests

- Selecting a model and then refreshing the catalog to another provider keeps
  the saved `provider/model` ref; the select shows it as `(current)` instead of
  silently switching to the first new model.
- A legacy bare id is upgraded to its canonical ref only when exactly one
  catalog entry carries it; with two providers exposing the same id nothing is
  guessed and the route answers `400 invalid_model_binding`.
- A failed catalog load shows the banner; Retry clears it and selects the first
  model.

## Evidence

- `cd frontend/svelte && bun run test:model-picker` -> 3/3 PASS
  (switch, ambiguous bare id, error recovery), headless Chromium, injected
  catalog fetcher: no `/api` call, credential or provider request.
- `svelte-check --tsconfig ./tsconfig.json` at `6f30fc37` -> 0 errors, 0 warnings.
- `node --experimental-strip-types --test tests/assistant.test.ts` -> 7/7 pass.

## Test isolation

The fixture is a separate Vite root under `frontend/svelte/tests/model-picker-fixture`
(`index.html`, `main.ts`, `App.svelte`, `vite.config.mjs`). It is not under
`src/routes`, nothing in `src/` imports it, and the app build only follows the
SvelteKit route tree, so no fixture route can ship. The command is opt-in:
`test:model-picker` is not part of `test:browser` or any CI lane.

## Open parity gap (assessed, not fixed)

Media viewer keyboard paging regressed in scoping. v1 binds arrows with
`useFocusedHotkey(winId, ...)` (`0c324015^:frontend/slices/media-viewer/
components/remote-view.tsx`), i.e. only while that window is focused. v2 uses
`<svelte:window onkeydown>` in `MediaViewerApp.svelte` and only skips form
fields, so ArrowLeft/Right page media even when another window is focused.
`WindowFrame.svelte` already emits `data-focused` on `.win-frame`, so the
minimal fix is to bail unless the viewer's own frame is focused; needs a DOM
test before claiming parity.

## Limits and next steps

- No full build, no CI browser-lane wiring, no deployment verification.
- Add `test:model-picker` to the browser lane once its runtime budget allows.
- Fix and test the media viewer focus scoping above, then re-run the media
  format tests.
- Runtime verification on a real host (provider switch through Settings) is
  still unverified.
