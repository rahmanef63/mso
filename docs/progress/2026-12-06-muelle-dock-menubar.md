# Muelle-inspired dock physics, grouping, smart-hide, and menu bar monitors

## Problem

MSO's macOS desktop shell had 34 registered apps in a fixed bottom dock with inline Gaussian
sizing inside `MacosDock.svelte`, no left/right edge placement or window-overlap smart-hide,
no folder grouping or hover multi-window switcher, and a menu bar that did not expose opt-in
host telemetry or Owner-only AI provider quota status.

## Change

- **Slice 1 (Dock physics, position, visibility):**
  - `frontend/svelte/src/lib/shell/dock-physics.ts` (new): pure, DOM-free critically-damped
    `SpringState` and continuous inverted-smoothstep `magnifySlots` (math adapted from
    `crafter-station/Muelle`, MIT License), plus `computeDockFootprint` and
    `isDockOccludedByWindows` for smart-hide overlap checks across `bottom`, `left`, and
    `right` edges.
  - `frontend/svelte/src/lib/shell/shell-prefs-store.ts`,
    `frontend/svelte/src/lib/settings/prefs-api.ts`,
    `frontend/svelte/src/lib/settings/browser-backup.ts`: extended `ShellPrefs` backward-compatibly
    with `dockPosition`, `dockVisibility`, `dockGrouped`, `menuBarStats`, and `menuBarAiUsage`
    through the existing `sv:shell` store and `hasValidShellPrefField` helper (no new
    `localStorage` key).
  - `frontend/svelte/src/lib/shell/ShellSettingsApp.svelte`: added controls for dock edge,
    dock visibility (`always` / `auto` / `smart`), dock folder grouping, compact host monitor,
    and Owner-only AI provider quota monitor.
- **Slice 2 (Dock app grouping and multi-window switcher):**
  - `frontend/svelte/src/lib/shell/dock-groups.ts` (new): pure `buildDockEntries` folding
    secondary apps into role-filtered folders (`Ops`, `Agents`, `Creative`, `Admin`) when
    enabled, plus `windowsForApp` sorted front-most first.
  - `frontend/svelte/src/lib/shell/MacosDock.svelte` and `WorkspaceRoot.svelte`: wired spring
    magnification, left/right vertical dock orientation, edge reveal strip, folder fan-out
    popover, and running-app window switcher popover with `New window` for `multi` apps,
    Escape dismissal, and focus return.
- **Slice 3 (Opt-in compact menu bar host telemetry):**
  - `lib/host/sys.ts`: added bounded Linux `/proc/net/dev` delta so `/api/v1/sys/stats` reports
    live non-loopback `net.rx`/`net.tx` throughput bytes/sec (falling back to zeros elsewhere).
  - `frontend/svelte/src/lib/shell/menubar-telemetry.ts` (new) + `MacosMenuBar.svelte`:
    opt-in polling controller using `/api/v1/sys/stats` only while enabled, authenticated, and
    visible, rendered in monospace `tabular-nums`.
- **Slice 4 (Owner-only AI provider quota monitor):**
  - `lib/contracts/ai-usage.ts` (new): secret-free DTOs (`AiUsageSnapshot`, `AiProviderUsage`,
    `AiUsageWindow`).
  - `lib/host/ai-usage-readers.ts`, `lib/host/ai-usage.ts`, `lib/host/ai-usage-api.ts`,
    `lib/host/sys-ai-usage-service.ts`, `app/api/v1/sys/ai-usage/route.ts` (new): read-only,
    `O_NOFOLLOW` bounded (`256 KiB`) local session readers and optional 5s-timeout quota probes
    for Claude Code, Codex, Gemini CLI, OpenCode, and Z.ai with a 5-minute TTL cache and 15s
    refresh cooldown. Zero tokens, API keys, emails, or host paths enter responses or logs.
  - `lib/agent/server.ts`: explicitly added `/api/v1/sys/ai-usage` to `OWNER_PREFIXES`.
  - `bin/mso`, `scripts/cli/commands.sh`, `scripts/cli/commands-host.sh`, `docs/CLI.md`: added
    the `mso ai-usage [--refresh]` CLI verb covering `GET /api/v1/sys/ai-usage`.
  - `frontend/svelte/src/lib/shell/menubar-ai-usage.ts` (new) + `MacosMenuBar.svelte` +
    `frontend/svelte/src/lib/demo/demo-adapter.ts`: Owner-only opt-in menu bar pill and
    accessible popover with manual Refresh and honest `Active` / `Sign in` / `Unavailable` states.

## Verification

- Backend unit tests: `lib/host/ai-usage.test.ts`, `app/api/v1/sys/ai-usage/route.test.ts`,
  `lib/agent/server-role.test.ts`, `lib/host/sys.test.ts`.
- Svelte unit tests: `frontend/svelte/tests/dock-physics-groups.test.ts`,
  `frontend/svelte/tests/menubar-telemetry-ai.test.ts`, `shell-prefs.test.ts`,
  `browser-backup.test.ts`, `browser-backup-flow.test.ts`.
- Static gates: `svelte-check`, `check:features`, `check-architecture`, `check-contrast`,
  `check-docs`, and `gate:smart`.

## Limits

- Live remote quota utilization bars depend on local CLI session credentials and outbound
  provider API reachability; when unreachable or `OS_AI_USAGE_LOCAL_ONLY=1`, MSO reports
  local session status honestly without fabricating quota percentages.
- Dock position, smart-hide, and menu bar monitors apply to the desktop macOS chrome; mobile
  shells (`ios`, `android`) and `dashboard` keep their existing layouts unchanged.
