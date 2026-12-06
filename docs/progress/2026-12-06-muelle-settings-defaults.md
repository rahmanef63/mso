# Expose Dock and Menu Bar controls in Settings Appearance and enable menu bar monitors by default

## Problem

After #450 landed, Dock and Menu Bar controls lived only inside the standalone `Shell Settings`
app (`/shell-settings`) and defaulted to off, so operators opening `Settings -> Appearance`
saw no new controls and no visible change in the menu bar on first load.

## Change

- `frontend/svelte/src/lib/settings/SettingsApp.svelte`: added a `Dock & Menu Bar` card under
  `Settings -> Appearance` with Dock position (`Bottom` / `Left edge` / `Right edge`), Dock
  visibility (`Always visible` / `Auto-hide` / `Smart-hide`), and `AppleSwitch` toggles for
  folder grouping, compact host telemetry, and Owner-only AI provider quota monitoring.
- `frontend/svelte/src/lib/shell/shell-prefs-store.ts`: set `menuBarStats: true` and
  `menuBarAiUsage: true` in `DEFAULT_SHELL_PREFS` so desktop macOS shells immediately display
  compact host telemetry (and the Owner-only AI quota pill) while remaining 1-click toggleable
  and preserving `dockPosition: "bottom"`, `dockVisibility: "always"`, and `dockGrouped: false`.
- `frontend/svelte/tests/shell-prefs.test.ts`: verified explicit `false` opt-out persistence
  alongside backward-compatible legacy migration.

## Verification

- `svelte:check` (0 errors, 0 warnings), 600 Svelte unit tests, `svelte:build`, `svelte:e2e`,
  `svelte:shells` (5 shells / 20 viewports), `check:features`, `check:architecture`,
  `check:contrast`, `check:docs`, and `gen-changelog --check`.

## Limits

- Existing browsers that already persisted `menuBarStats: false` or `menuBarAiUsage: false`
  in `sv:shell` keep their saved choice until toggled in `Settings -> Appearance`.
