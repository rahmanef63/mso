# Apple review acceptance harness

## What landed

`frontend/svelte/tests/apple-review-acceptance.mjs` plus `apple-review-fixtures.mjs`: an
independent, read-only acceptance suite for the Apple OS shell surfaces. It runs against a
production `vite build` served by `vite preview` (or the Rust host with `--origin=rust`),
uses synthetic fixtures only, and touches no product source.

Covered, per viewport and theme (320x568, 390x844, 1024x768, 1440x900):

- document overflow, applied theme, loading-state residue, dock clearance, pinned chrome
- phone sheet scroll ownership, Files folder navigation, keyboard focus-visible ring
- Settings Appearance controls, 44px hit targets on phone
- desktop Settings pane scrolling and About reachability, Files body bounded by the window,
  Files owning its own scroll, Finder/Pane chrome staying in frame, dock non-overlap
- malformed `/api/prefs` surfacing a readable in-window error pane
- iPad split (1024x768, 768x1024): both panes laid out, single-panel below the 36rem
  threshold, each pane scrolling itself, Files pane filled, no document scroll
- iPhone home tiles, App Library sheet, bounded sheets with tall content, single search
  affordance in the Files header

`--origin=self-test` runs every probe against a synthetic DOM and asserts it both bites on
the bad case and clears on the good case, so a probe that silently stops measuring fails.

## Defect fixed in this branch

The harness failed all 12 viewport x theme runs on `page-errors` because `/sw.js` 404s under
`vite preview`. That path is generated in production: `scripts/server.mjs` rewrites it to the
`/api/sw` route, and the dev proxy allowlist does not cover either. The failure said nothing
about the Apple shell.

Fixed by neutralizing `navigator.serviceWorker.register` in a Playwright context init script
(`stubServiceWorker`). Route interception cannot cover it, because the browser rather than the
page requests the worker script. The console/pageerror collector is unchanged, so a real
console error still fails the run.

## Verification actually run

```
cd frontend/svelte && bun run build          # production bundle for vite preview
node tests/apple-review-acceptance.mjs       # 166/166 checks, 0 defects, 0 page errors
node tests/apple-review-acceptance.mjs --origin=self-test   # probes verified both ways
bun run gate:smart                           # smart-gate passed (mode=svelte-only)
```

`bun run gate:smart` covers `check:features`, the instance-literal guard, `svelte-check`
(0 errors/0 warnings), the Svelte node test suite, and the browser suites.

## Limits

- Not wired into a package script or CI journey; it is a manual/opt-in acceptance run.
- The Rust-host leg (`--origin=rust`) is untested on this machine: no `cargo`, so
  `rust-shell/target/release/mso-shell-host` does not exist and `startRustHost` returns null.
- Two Svelte node tests (`cutover-drill.test.ts`) also fail on this host for the same missing
  `cargo`; both are byte-identical to `main`, so the failure is environmental.
