# Apple review acceptance harness

Adds an independent, machine-checkable acceptance suite for the Apple OS shell. Read-only on
product source: it measures the shipped build and reports defects rather than patching them.

Files:

- `frontend/svelte/tests/apple-review-acceptance.mjs` (1931 lines)
- `frontend/svelte/tests/apple-review-fixtures.mjs`

Run:

```bash
cd frontend/svelte && bun run build
node tests/apple-review-acceptance.mjs --out-dir=/tmp/opencode/qa --label=before
node tests/apple-review-acceptance.mjs --origin=self-test   # verify the probes themselves
node tests/apple-review-acceptance.mjs --viewport=390,1440
```

Exit code `0` all pass, `1` at least one defect, `2` harness error. Every check, its
thresholds and the desktop/iPad-only cases are documented in the harness header.

## Design decisions worth keeping

- **Mechanism assertions, not ratios.** The Files body defect is "`files-body` is larger than
  the window", so the check is `files-body <= win-body + 1` plus "the inner list owns the
  scroll". A "content fills the pane" ratio passes on a broken layout and was removed.
- **40-entry Files fixture.** The shared 2-entry fixture makes `files-body` 161px, which fits
  by accident and hides the overflow. `createFilesFixture(40)` guarantees the overflow.
- **iPad split needs the device switcher.** An open app window hides `.ios-home-stage`, so
  every iPad metric reads 0x0 and passes. The harness reloads until no window is open, then
  measures each pane separately.
- **Screenshots are validated.** Every capture is rejected unless its dimensions match the
  viewport and its pixel variance proves real content, so blank or cropped captures fail.
- **`--origin=self-test`** runs each probe against a synthetic DOM and asserts it both bites
  on the bad case and clears on the good case. Without it a probe that always passes is
  indistinguishable from a green product.

## Environment limits found while running it

- `/sw.js` exists only in production: `scripts/server.mjs` / `lib/http/router.ts` rewrite it
  to the generated `/api/sw` route, and `vite preview` has neither. Playwright route
  interception never sees the registration fetch because the browser, not the page, requests
  the worker script, so the harness neutralizes `navigator.serviceWorker.register` in an
  init script instead of weakening the page-error check.
- `vite preview` serves `build/`, so `bun run build` must run before the harness. The report
  records `buildPresent`; there is no explicit guard yet, so a missing build still surfaces as
  the SvelteKit preview error inside `startVitePreview`.
- `cutover-drill.test.ts` (part of the `svelte check` suite) spawns `cargo build`. It fails on
  a host without `~/.cargo/bin` on `PATH`, and it passes with `PATH="$HOME/.cargo/bin:$PATH"`
  (verified here: 2/2 tests pass with that PATH). That is a host prerequisite, not a harness
  defect.

## Verified on this host

- `--origin=self-test`: all probes pass (self-test green).
- Full run: 166 checks, 0 defects, 0 page errors after the service-worker stub. The 12
  `page-errors` / `ipad-page-errors` failures before it were all `/sw.js` 404. Two
  `.workspace` visibility timeouts appeared on one earlier run and cleared on re-run.

## Follow-up: file-length ratchet and the temp-dir alert

Two review findings landed after the first push.

**CodeQL `js/insecure-temporary-file` on the harness.** The default `--out-dir` was a fixed
path under the shared temp directory, so screenshots and the JSON report were written into a
directory another local user could pre-create as a symlink. `mkdtempSync` now creates a fresh
0700 directory per run and the resolved path is printed. An explicit `--out-dir` is still
honoured and created, because that path is the caller's choice.

**`filesOver220 48 / max 47` in the architecture ratchet.** The single 1931-line harness
crossed a ratchet that may only stay equal or decrease, so the file was split rather than the
baseline raised:

```text
apple-review-acceptance.mjs        driver: args, report, run order, teardown
apple-review-config.mjs            viewports, themes, bar selectors, hit targets
apple-review-probes-chrome.mjs     overflow, entry scroller, dock clearance, pinned chrome
apple-review-probes-panes.mjs      pane scrollers, Files mechanism, dock non-overlap
apple-review-probes-phone.mjs      Home/Library, bounded sheet, header, prefs error, dock
apple-review-probes-ipad.mjs       iPad split, pane scroll, split entry
apple-review-probes-utils.mjs      theme, hit targets, loading, focus
apple-review-suite-files.mjs       one viewport: Files, theme, loading, folder navigation
apple-review-suite-settings.mjs    one viewport: keyboard reachability, Appearance
apple-review-suite-panes.mjs       desktop: Settings pane scroll, About reachability
apple-review-suite-mechanism.mjs   desktop: Files containment and inner scroller
apple-review-suite-phone.mjs       phone: Home, Library, bounded sheet, Files header
apple-review-suite-targets.mjs     phone: 44px hit targets
apple-review-suite-ipad.mjs        iPad split suite
apple-review-suite-prefs.mjs       malformed /api/prefs error pane
apple-review-suite-screenshots.mjs screenshot validation
apple-review-selftest*.mjs         probe verification against a synthetic DOM
apple-review-screenshots.mjs       capture and PNG analysis
apple-review-fixtures.mjs          Files 40-entry fixture, malformed prefs, SW stub
```

Every module is under 220 physical lines, so `filesOver220` stays at 47/47. The split is
navigational only: nothing about the assertions changed.

Re-verified after the split:

```text
node tests/apple-review-acceptance.mjs --origin=self-test   # pass: true, 110/110 probes
node tests/apple-review-acceptance.mjs                      # pass: true, 166 checks, 0 defects, 53 screenshots
node scripts/check-architecture.mjs                         # filesOver220 47/47 PASS, architecture healthy
bun run gate:smart                                          # smart-gate passed
```
