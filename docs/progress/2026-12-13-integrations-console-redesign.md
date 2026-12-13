# 2026-12-13: Integrations console 3-pane workspace rail and mobile redesign

Integrations now reads as a three-pane console on desktop: a sticky far-left
workspace rail, a connections sidebar, and a directory or provider detail in
the last pane. The rail lists one button per credential owner, and its `+`
control opens an inline popover that creates a new user workspace, so every
action still names its owner before it runs.

The directory groups providers into two columns by category. Categories beyond
the primary set move into a `More` overflow menu instead of widening the
header. Provider detail keeps the MCP quick commands, connection status and
setup forms, and adds back and forward movement through a small navigation
history that resets when the selected owner changes.

Mobile gets its own stylesheet and state module, not a second desktop tree.
`IntegrationsMobile.css` hides its rules behind a desktop guard and repeats the
phone layout through a container query and a viewport query, so the desktop
console keeps its markup and spacing. Above the fold, a 4-column `Apps` icon
showcase carries green and amber check badges and a `See all` control. Provider
rows become grouped insets with `Category · Description` plus a check circle or
a chevron, `+ Add workspace` is an inset row, and search is a `position: sticky`
bottom pill with a removable filter chip and a circular filter popover for
`Connected only`, `Category` and the existing MSO views. The mobile surfaces
stay solid: no `backdrop-filter` anywhere.

Owner-scoped single-owner behaviour, the Convex single-provider project
dimension, and the seven existing Playwright suites are unchanged.

## Verification

- `integrations-view-state.test.ts`, `integrations-mobile-state.test.ts` and
  `integrations-console-ui.test.ts`: 44 tests pass, 0 fail.
- `node scripts/check-architecture.mjs`: healthy within ratchets.
- `node scripts/check-features.mjs`: healthy within ratchets.
- `node scripts/check-contrast.mjs`: 0 failures below WCAG AA in light and dark.
- `bun run svelte:check`: svelte-check clean, 863 tests pass, 2 skipped, 0 fail.
- `bun run svelte:build`: static build written.
- Browser and visual QA: seven Playwright suites cover the console
  (integrations, integrations shell, MCP page layout, Google integrations, and
  the owner switch, owner filter and owner race browser suites). Desktop and
  mobile passes were checked at 320, 390, 768 and 1440 px, light and dark, and
  at 200% text.
