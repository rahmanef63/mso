# App icon and desktop widgets: v1 to Svelte/Rust migration

Scope check before writing code, so the plan is based on what exists rather than what the
file names suggest.

## What v1 actually had

| Piece | Lines | Where |
| --- | --- | --- |
| `app-icon.tsx` | 65 | flat/skeuomorphic tile with `iconFill` branding escape, sheen, top hairline, badge |
| `app-badge.tsx` | ~60 | unread count, attention dot, progress ring, mounted inside every icon |
| `widget-registry.ts` | ~120 | 16 widget types, enable/disable, order, S/M/L size, `mso:desktop-widgets` persisted |
| `desktop-widgets.tsx` | 140 | free drag on the wallpaper layer, right-click size/remove, `ResizeObserver` clamping |
| `widget-cards.tsx` | 96 | card chrome shared by every widget |
| `widgets-defs.tsx` + `-apps` + `-vps` | 380 | the 16 render implementations |
| `widget-picker.tsx` | ~90 | live-preview gallery to add widgets |
| `timer-widget.tsx`, `embed-url.ts`, `md.ts` | ~200 | timer, URL validation, markdown |

## What Svelte has now

`AppSquircleIcon.svelte` (142 lines + 28 CSS) is a **static tile**: `resolveAppIcon` gradient or
brand mark, glyph fallback, `onImageError`. It has no sheen, no top hairline, no badge, and no
`iconFill` path. That is the gap on the icon side.

`WidgetsBar.svelte` (176 lines) is **not** the v1 widget system. It renders a clock and a status
line. There is no widget registry, no membership, no sizing, no drag, no picker. The name
overlaps; the feature does not exist.

`desktop-icons-data.ts` is the desktop *icon* arrangement, which is a different surface.

## Rust side

`rust-shell/crates/mso-shell-core/src/sys_metrics.rs` already exposes `cpu_pct`, `cpu_cores`,
`mem_used`, `mem_total`, `disk_used`, `disk_total`, `net_rx`, `net_tx`, and
`app/api/v1/sys/stats/route.ts` serves it. Every data-backed widget v1 had (cpu, mem, disk, net,
uptime) is therefore already fed by the native host. **No new Rust code is needed for the data
half.** Adding one would duplicate a working endpoint.

What Rust does *not* have is anything widget-specific, and it should not: widget layout is
per-browser state, which the shell already owns in localStorage. Putting layout in the native
host would make two browsers on one host fight over one arrangement.

## Plan, in dependency order

1. **Icon tile parity** — port the three v1 visual layers into `AppSquircleIcon` as tokenised
   CSS: sheen, top-biased hairline, and the `iconFill` escape. Branded apps keep owning their
   shape (already decided in #420); this is about the *generated* tiles looking like v1.
2. **App badge** — a Svelte badge store (`runes`) plus an `AppBadge` slot inside
   `AppSquircleIcon`, so dock, taskbar, launchpad and home all get it once.
3. **Widget registry** — a pure TS module: 16 types, enabled set, order, S/M/L, persisted under
   `mso:desktop-widgets` with the v1 key adopted so an existing user keeps their layout.
4. **Widget cards + definitions** — the five data widgets first (cpu, mem, disk, net, uptime)
   reading the existing `/api/v1/sys/stats`, then clock/calendar/timer/tasks/notes.
5. **Desktop layer + picker** — free drag with `ResizeObserver` clamping, right-click
   size/remove, live-preview picker.

## Constraints this has to respect

- `filesOver220` is at exactly 47/47. Every new component must either stay under 220 lines or
  split its CSS, as the Apple components do.
- A new module directory under `frontend/svelte/src/lib/` needs a `feature-contracts.ts` entry
  and colocated tests, or `check:features` fails.
- No new `localStorage` module outside `shell`, or the `rawLocalStorageSlices` ratchet trips.
  The widget store must go through `getShellStorage`.
- `AppSquircleIcon` is now used by `MacosDock`; changing its markup must keep that call site and
  its `onImageError` contract working.

## What is deliberately not in this slice

Drag-to-resize beyond the three S/M/L sizes, per-widget theming, and syncing widget layout
across devices. v1 did not have them either, and the first one changes the persistence shape.
