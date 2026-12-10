# 2026-12-10 shell and phone UI consistency

Branch `cursor/ui-audit-shell-d617`, worktree `~/.cache/mso-worktrees/mso-ui-audit-c`, based on `main` at `f0be2f3e`.

## Shell fixes

- Phone widget row. At viewport max-width 640px, iOS and Android `.desktop-widgets[data-mode="stack"]` stay `position: relative` in the home column. The previous `bottom` / `left` / `right` offsets shifted the CPU and memory cards over the in-flow Workspace widgets strip.
- Android dock. `.android-dock.app-dock` is `width: 100%`, `max-width: 100%`, `min-width: 0`, `box-sizing: border-box`, and `overflow-x: auto`. Extra icons scroll. Dock items keep the existing 46px floor.
- iOS touch targets. Phone status shell select, status buttons, the Search pill, and the Home indicator are at least 44px. iPad status buttons stay at 24px so they fit the 32px iPad status bar. `AppleSegmented` stays 28px. Desktop Code Editor and Terminal toolbars were not restyled. `MobileAppBar` iOS actions were already at least 44px.
- Control Center theme. `.cc-select-grid` is one `minmax(0, 1fr)` column, and the theme radiogroup wraps inside the card so Auto, Light, and Dark are not clipped. Existing colour tokens are unchanged.
- Memory Graph filters. Kind and search are normal flow: label, then control, gap `0.375rem`, `min-width: 0`. `MemoryGraphApp.css` does not position that select, so the canvas stylesheet was left alone.
- Contract counts. `frontend/svelte/src/lib/` has 24 directories. `feature-contracts.ts` has 24 contracts (`frame` 19, `support` 2, `iframe` 2, `shell` 1). The same table also had stale app counts: `APP_SLUGS`, `DOCK_APPS`, and `LOADERS` are 37; shell Svelte files are 36; `--ui-control-height` appears 31 times in 30 Svelte files. `docs/SLICE-CATALOG.md` already says 24 and was not edited.

## Files tab bar

`FilesTabBar.svelte` shows the strip only when `tabs.length > 1` or `closedCount > 0`. `openNewTab()` replaces `ui.workspace` with `openTab()`, which appends a tab. `atlasUi` is `$state`, and `FilesWorkspaceBars.svelte` passes `atlasUi.workspace.tabs` into the strip. That update path is reactive. The hide rule was not changed.
