# 2026-12-07 device-first-open and phone title duplication

Branch `fix/device-first-open`, worktree `~/.cache/mso-worktrees/mso-device-first-open`,
tested tree `0bf33917` (base) with three commits on top.

## Reported symptom

On the VPS cockpit, an owner signing in for the first time was met by a Devices panel
over the desktop before touching anything, which read as a broken feature opening by
itself.

## Root cause (verified)

`frontend/svelte/src/lib/shell/WorkspaceRoot.svelte` auto-opened the Devices window in
`handleSessionChange` whenever an owner session became authenticated and the chrome was
not iOS/Android. The guard (`ownerDevicesOpened`) lived in component state, so it reset
on every reload: the panel reappeared on each page load, not only on the first sign-in.
The behaviour arrived with the 5-shell fidelity restore (#367).

## Fix

- `WorkspaceRoot.svelte`: sign-in no longer opens any app. Devices stays reachable from
  the desktop icon, the dock group, the app launcher and the `/devices` deep link. A
  pending device approval stays a host-CLI concern, not a surprise window.
- `DevicesPanel.svelte`: the self marker shipped as `Owner fixture(This device)` because
  Svelte collapses a lone leading space inside an `{#if}` block. Now an explicit spaced
  string.
- `SettingsApp.svelte`: on the iOS stack the shell app bar already renders the app title
  as the large title, and the root pane rendered a second `<h1>Settings</h1>`, so a phone
  showed the name twice above the same search field.

## Evidence

`frontend/svelte/tests/first-open-window.browser.mjs` (wired into `test:browser`, so CI
runs it through `svelte:e2e`). Red on the parent commits, green on this branch:

| Assertion | Parent commit | This branch |
|---|---|---|
| windows after owner sign-in at 1280 | `["Devices title bar"]` | `[]` |
| Devices opened explicitly | one window, closes, reopens | same |
| `/devices` deep link | opens the panel | same |
| windows after owner sign-in at 390 | `[]` | `[]` |
| h1 nodes reading "Settings" at 390 | 2 | 1 (app bar) |

Captured with Playwright Chromium against the release fixture (synthetic owner device,
synthetic password, throwaway state dir). No live owner session, cookie, or credential
was read.

| Artifact | Path |
|---|---|
| before, 1280 first sign-in | `/tmp/opencode/qa-device-first-open/desktop-1280-fresh.png` |
| after, 1280 light/dark | `/tmp/opencode/qa-device-first-open/after-desktop-1280-*.png` |
| after, 390 / 320 light+dark | `/tmp/opencode/qa-device-first-open/after-phone-390-*.png`, `after-edge-320-light.png` |
| settings before/after at 390 | `/tmp/opencode/qa-shell-chrome/390-settings.png` (recaptured after the fix) |

Layout checks at 1280, 390 and 320: no horizontal overflow (`scrollWidth === clientWidth`),
no console errors, no page errors.

## Apple reference comparison

Reference: `rahmanef63/apple-os-shell` at `5f0e135` (local `~/projects/apple-os-shell`,
origin verified), `docs/img/mac-settings-light.png` and `docs/img/iphone-settings.png`.

- Desktop Settings keeps one title bar plus one in-body pane header, matching the
  reference, which also repeats the pane name in the window title and content.
- Phone Settings now matches the reference: app bar title, search, inset grouped rows.
- Files and Devices each render one window frame and one feature body; no duplicated
  frame, padding or nested scroll container was measured on either.

## Known, not fixed here

- Desktop widget cards overlap the desktop icon grid at 1280 (System Monitor sits over
  the fourth icon column). Separate layout decision; left untouched.
- The release fixture has no files backend, so Files renders `MSO files API request
  failed (400)` with a Retry control. That is fixture scope, not a production claim.

## Gates

`svelte-check` 0 errors / 0 warnings, `check-features`, `check-architecture`,
`check-contrast` (light and dark) all pass, `gen-changelog --check` defers on a feature
branch as designed.
