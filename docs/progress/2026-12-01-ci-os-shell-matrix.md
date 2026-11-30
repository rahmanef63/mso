# 2026-12-01: OS shell matrix runs in CI

## What was wrong

`frontend/svelte/tests/os-shell-matrix.mjs` existed and `frontend/svelte/package.json` had
`test:shells`, but nothing ran it: the root `package.json` had no script for it, and
`.github/workflows/ci.yml` stopped at `svelte:e2e`. Lane 10 (#427) repaired the suite and the
editor lane (#409) left the same note behind: a shell regression could land green.

## Change

- `package.json` adds `svelte:shells` (`cd frontend/svelte && bun run test:shells`).
- `.github/workflows/ci.yml` runs `bun run svelte:shells` in `verify` right after
  `Svelte 5 browser journeys`, where Playwright Chromium is already installed.
- `scripts/ci-audit-contract.test.ts` pins the wiring: the step must sit directly after the
  browser journeys and must not carry `continue-on-error`, and the root script must keep
  delegating to the isolated suite.
- `CONTRIBUTING.md` lists `svelte:shells` in the v2 verification loop.

## What degrades, and what does not

The suite already distinguishes gaps from failures, so no CI flag was needed:

| Section | Linux runner | Fails the job |
| --- | --- | --- |
| Chromium: assets, deep links, shell prefs, 5 shells, multi-window, editor drawer, iOS modern, demo mode, 20 overflow viewports, accessibility | runs | yes |
| WebKit | reports `status: "blocked"` when the browser cannot launch (CI installs Chromium only, this host lacks `libicudata.so.78`) | no |
| Rust host | `rustBinaryAvailable: false`, `B_deepLinks.rust: null` when `rust-shell/target/release/mso-shell-host` is absent | no |

Chromium assertions stay strict: every shell in `SHELL_MATRIX` must render its Settings and
Files variant, subfolder round trip included, at zero console errors, and the overflow matrix
must report no horizontal scroll at any of 20 viewport/scale combinations.

## Verification

Local, `umask 077`, Node 26.7.0 on this WSL host:

```sh
bun run svelte:check    # svelte-check 0 errors 0 warnings; node --test suite passes
bun run svelte:build    # static build to frontend/svelte/build
bun run svelte:shells   # exit 0, "pass": true, 5/5 shells, 20 viewports, 0 overflow, no failures
bun run typecheck       # clean
bun run lint            # 0 warnings
bun run check           # all repository gates pass
bun run gate:smart -- --pr-fast
```

`node tests/os-shell-matrix.mjs` takes about 19 s on this host. WebKit reports `blocked`
(`libicudata.so.78` missing) and the Rust host is absent, so both are recorded as gaps while the
job still exits 0.

## Remaining

- WebKit and the Rust host stay unverified in CI. Adding `playwright install webkit` plus the
  host libraries to the job would turn WebKit from `blocked` into a real assertion.
