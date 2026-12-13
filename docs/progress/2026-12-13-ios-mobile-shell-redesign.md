# Lock iOS mobile shell viewport and repair mobile feature layouts

Replaced the unbounded document-scrolling iOS mobile shell with a visual-viewport
locked shell (`--mso-visual-vh` with pinch-zoom guard) ported cleanly from MSO v1
patterns into Svelte 5.

- Deduplicated `env(safe-area-inset-*)` across `.workspace`, `IosHomeScreen`,
  `AndroidShell`, dock, and sheet footers so open apps sit edge-to-edge without
  purple wallpaper gaps or stacked home bars.
- Gated the simulated clock, Dynamic Island, and visible home pill to desktop
  bezel preview (`isFramed` / `isPhoneBezel`), keeping real phones free of
  status-bar and System Monitor collisions.
- Wired capture-phase `.win-body` scroll tracking in `IosHomeScreen` so
  `MobileAppBar` collapses cleanly on scroll, and fixed Modern pill clipping on
  two-row large titles.
- Eliminated triple stacked headers and double padding in Settings (`Software
  Update`, `Audit Log`, `Account & Device`), added `"settings"` to `EDGE_APPS`,
  and scoped leaking Settings and Infrastructure stylesheets.
- Fixed mobile grid clipping in Code Editor, stale 118px bottom inset in iOS
  Files, unstyled `DevicesPanel`, nested vertical scroll traps across feature
  apps, modal safe-area/z-index/`dvh` sizing, and Apple review scroll probes.
