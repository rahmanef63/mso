# Dynamic MSO interface contract

Required contributor rules for every feature live in [FRONTEND-CONTRACT.md](./FRONTEND-CONTRACT.md).
This document describes the implementation seams; it does not claim every feature is migrated.

This is a refinement of the existing five shell identities in [DESIGN.md](../DESIGN.md).
Shell chrome stays platform specific; feature behaviour and state are shared. Public MCP
tools and authorization are unchanged.

Everything below describes the Svelte 5 static UI under `frontend/svelte/src/`. There is no
React tree left to describe: `frontend/slices/` and `components/ui/` are gone from `main`,
and `ShellManifest`, `<AppFrame>`, `useFeatureState` and `app/globals.css` are not part of
this frontend.

## Configuration and ownership

| Level | Owner | Contract |
| --- | --- | --- |
| Shell | `SHELL_DESIGN_PROFILES[chrome]` in `frontend/svelte/src/lib/shell/shell-design.ts` | `density`, `mobileNavigation`, `settingsNavigation`, `filesVariant`, `windowed`, `edgeToEdgeApps` |
| Feature | the module's own Svelte component and CSS | Own breakpoints, content hierarchy, loading/empty/error state |
| Shared primitives | `frontend/svelte/src/lib/shell/*.svelte` and `frontend/svelte/src/styles.css` | Control geometry, semantic colour, focus, disabled and busy states, dialogs |

The shell layer is a data table plus stylesheets, not a manifest object. A shell profile is
one record keyed by `ChromeProfile`:

```ts
// frontend/svelte/src/lib/shell/shell-design.ts
export const SHELL_DESIGN_PROFILES: Readonly<Record<ChromeProfile, ShellDesignProfile>> = {
  macos: {
    id: "macos", family: "apple", density: "compact",
    mobileNavigation: "none", settingsNavigation: "macos-sidebar",
    filesVariant: "finder", windowed: true, edgeToEdgeApps: EDGE_APPS,
  },
  // windows / ios / android / dashboard follow the same shape
};
```

`designProfileFor(chrome)` falls back to `macos` for an unknown profile. There is no
per-window metric override object and no settings editor for layout metrics.

### Shared workspace themes

The workspace maps the active preset to semantic text, grouped surfaces, cards and
separators. Stock mode removes the preset stylesheet. Keep accessibility overrides
and the system preference for reduced motion effective. Use `--focus-width` for
focus indicators. The shell owns safe-area padding and window scroll clearance.

Use the shared semantic typography scale declared in `styles.css` and specialized per shell
in `shell/feature-surface.css` (`--type-large-title`, `--type-title-1`..`--type-title-3`,
`--type-headline`, `--type-body`, `--type-callout`, `--type-subhead`, `--type-footnote`,
`--type-caption-1`, `--type-caption-2`, `--type-window-title`, `--type-toolbar`, `--lh-*`,
`--track-*`, `--weight-*`), alongside `--compact-body`, `--touch-body`, `--touch-line-ratio`,
`--touch-tracking` and `--touch-large-title` for Apple shell roles. Virtual rows need the
resolved length `--touch-line`. Finder and the desktop menu share `--command-menu-*`. Keep
toolbar targets and local content geometry distinct. Keep embedded applications behind their
own frame policy.

After a frontend build, run `node tests/workspace-review.mjs --apple --theme=light`
and repeat with `--theme=dark` from `frontend/svelte`. The offline demo chooses
Modern Minimal in Settings, samples each feature root or runtime host, then resets
the preset. Inspect the recorded screenshots separately for visual comparison.

### Control geometry and tokens

`frontend/svelte/src/styles.css:47` declares `--ui-control-height: 2.5rem` once at `:root`,
and 34 usages across 32 Svelte files consume it. `button`, `input` and `select` inherit it as
a minimum height (`styles.css:373-374`), so a new control gets the shipped geometry for free.

Tokens with real declared values, all in the token sheet:

| Token | Light | Dark | Line |
|---|---|---|---|
| `--surface` | `#f2f2f7` | `#1c1c1e` | `styles.css:23`, `:72`, `:119` |
| `--text` | `#1c1c1e` | `#f2f2f5` | `:32`, `:81`, `:128` |
| `--muted` | `#52525b` | `#b4b4c0` | `:33`, `:82`, `:129` |
| `--border` | `rgba(60,60,67,0.16)` | `rgba(255,255,255,0.13)` | `:34`, `:83`, `:130` |
| `--accent` | `#1f6df0` | `#0a84ff` | `:35`, `:84`, `:131` |
| `--danger` / `--warn` / `--ok` | `#d70015` / `#92400e` / `#166534` | `#fca5a5` / `#fcd34d` / `#86efac` | `:37-41`, `:86-90`, `:133-137` |
| `--blur` | `26px` | `26px` | `:19`, `:68`, `:115` |
| `--ui-control-height` | `2.5rem` | `2.5rem` | `:47` |

Each window overrides the base control height and declares
`--feature-gap`, `--ui-control-padding` and `--feature-sidebar-width` in
`shell/feature-surface.css`. Use the [presentation rules](./FRONTEND-CONTRACT.md)
for sizing and navigation. A feature can change the arrangement of its tools
when the user resizes a window without changing the active OS profile.

### Per-shell presentation

| Chrome | `density` | `settingsNavigation` | `filesVariant` | `windowed` | `mobileNavigation` |
| --- | --- | --- | --- | --- | --- |
| `macos` | compact | `macos-sidebar` | `finder` | yes | none |
| `windows` | compact | `windows-rail` | `explorer` | yes | none |
| `ios` | comfortable | `ios-stack` | `ios-files` | no | ios |
| `android` | comfortable | `android-list` | `android-files` | no | android |
| `dashboard` | dense | `dashboard-tabs` | `dashboard` | no | none |

`EDGE_APPS` (`shell-design.ts:40`) is shared by all five profiles and lists the 13 surfaces
that render without window padding: `terminal`, `editor`, `workflows`, `memory`,
`image-editor`, `media-studio`, `reel-editor`, `camoufox`, `n8n`, `t3`, `files`,
`settings` and `integrations`. Settings and Integrations own their shell-matched outer
padding, so they opt out of the window body padding too.

The mobile surface is chosen by `resolveActiveShell` in `shell-prefs-store.ts`, with
`MOBILE_VIEWPORT_MAX_PX = 640` (`chrome-profile.ts:11`) as the boundary. Defaults are
`{ desktop: "macos", mobile: "ios", override: "auto" }`. A compact desktop window keeps the
desktop shell; it does not switch to the mobile shell because the window is narrow.

## Feature state

`frontend/svelte/src/lib/shell/window-feature-state.ts` is the exact-window ephemeral store:

```ts
import { getWinState, setWinState } from "../shell/window-feature-state.ts";

let section = getWinState<SettingsSectionId | null>(winId, "settings.section", null);
setWinState(winId, "settings.section", next);
```

The map is keyed by window ID, so every shell mount of the same window reads the same
bucket, and window close prunes it via `clearWinState(id)` in `WorkspaceRoot.svelte`.
Nothing is written to disk and nothing is shared across users.

Adopters today include `editor/CodeEditorApp.svelte` (`editor.draft`),
`files/FilesManager.svelte` and `files/files-mount.ts` (`files.draft`) and
`settings/SettingsApp.svelte` (`settings.section`), plus Agent Groups, Agent Vault,
Assistant, App Store, Create App, Docs, Integrations and Jellykit. Run
`rg -l "getWinState|setWinState" frontend/svelte/src/lib` for the current list. The rest of
each module's state is local `$state`. Reactivity comes from
Svelte 5 runes: `$state`, `$derived`, `$derived.by`, `$effect`, `$props`. There is no
`useFeatureState` hook and no external store library.

Durable and preference state has separate owners:

| Kind | Owner | Persistence |
| --- | --- | --- |
| Shell choice, appearance switches | `shell-prefs-store.ts` | `sv:shell` under validation and legacy-shape recovery |
| Accent, bold text, text size | `WorkspaceRoot.svelte` helpers | `mso.shell.accent`, `mso.shell.boldText`, `mso.shell.textSize` |
| Window layout | `window-store.ts` (`serializeLayout`, `hydrateLayout`) | version-1 JSON, invalid entries dropped |
| Feature records | the module's `*-api.ts` via the backend | server response |

Private mode and quota failures are nonfatal everywhere: every accessor is wrapped in
try/catch and the failure degrades to session-only behaviour.

## State and geometry

`window-store.ts` keeps the user's intent and the rendered projection apart. Every window
carries `x/y/w/h` plus `z`, `minimized`, `maximized`, optional `pinned` and `prevRect`.
Snap and maximize store the pre-change rectangle in `prevRect`; a viewport change does not
write back into that stored intent. `MIN_W = 240` and `MIN_H = 180` floor the geometry, and
`SNAP_GAP = 8` separates snapped regions.

Hydration is defensive by design: `hydrateLayout` rejects a wrong `version`, a non-array
`windows` payload, a bad rectangle, a duplicate ID, and the keys `__proto__`, `constructor`
and `prototype`. A partially corrupt saved layout loses only the offending entries.

URL state goes through `stateToUrl` and `urlToApp`. Reserved prefixes (`/api`, `/_next`,
`/mcp`, `/oauth`, `/.well-known`, `/a2a`) are excluded from app routes so a deep link can
never be captured as an app slug.

Window crashes are isolated per window: `WindowFrame.svelte:566` wraps the body in
`<svelte:boundary>` with a fallback that names the failed window and offers Retry or Close,
leaving other windows usable.

## Feature corrections in force

- Integrations: solid sidebar background; one sidebar scroll; full owner picker header;
  container-based initial inert state measured before visual transforms; resized panes reset
  navigation correctly; stale observers disconnect on redraw; credential fields use three
  desktop columns with grouped icon actions; duplicate source badges collapse; Composio
  tools and session use progressive disclosure.
- Manager readiness: the iframe posts a ready event after mounting. The parent accepts the
  exact event only from that iframe and the same origin. A non-empty iframe `src` is not
  success.
- Workflows: separate no-automation and no-match copy, Clear filters, a real View sources
  action, and confirmation before discarding changes on close, reload or changing
  workflow/session.
- Dialogs, drawers and sheets: semantic opaque surfaces and inherited feature spacing.
- Dock: overflow scrolling without magnification on touch or reduced motion; the icon row
  never spills past the viewport.
- n8n: pending requests abort on replacement and unmount; initial loading differs from
  not-configured; external frames reset on URL changes and retain Open plus an origin-home
  fallback.
- System Monitor: live sessions show real CPU, memory and disk from the host. GPU figures
  are limited to demo mode.

## Known limits

Stated plainly because a green gate does not cover them:

- **`AppFrame` is not a thing here.** `scripts/check-features.mjs` keeps the V1 metric names
  but measures the Svelte equivalent: `frameSlicesWithoutAppFrame` is reachability from the
  shell, `slicesWithoutBarrel` is cross-module imports into an implementation subtree, and
  `slicesWithoutTests` is a module no test imports. A passing run does not prove that every
  journey inside a module works.
- **Feature style ratchets are locked at zero.** `fixedRadiusDeclarations` and
  `pixelFontSizeDeclarations` are now `0 / 0` across all 25 non-shell feature modules in
  `feature.boundaries.json`. Shell-owned chrome under `lib/shell/` remains exempt so each OS
  shell can express exact platform chrome metrics.
- **Most modules keep local `$state`.** Three modules use the exact-window store. Do not
  infer whole-product migration from that.
- **Settings has 11 sections, not 4.** The earlier four-tab description (Preferences,
  Account, Updates, Audit) is stale: `SETTINGS_SECTIONS` in `settings/settings-sections.ts`
  declares `appearance`, `quicklinks`, `models`, `mcp`, `a2a`, `memory`, `system`, `account`,
  `updates`, `audit` and `about`, rendered in five different navigation modes.

## Verification and operational limits

Targeted regression tests live in `frontend/svelte/tests/` and run with
`node --experimental-strip-types --test tests/*.test.ts`. They cover window round trips,
layout hydration, shell preferences, lazy modal loading, per-shell design profiles and the
feature modules. Three Chromium journeys run separately via `bun run test:browser`. Type
checking is `bun run check` in `frontend/svelte/` (`svelte-check`), not `tsc` on a React tree.

Browser checks use a disposable release fixture with synthetic credentials and private
stores. They must inspect actual readiness, keyboard access, scroll bounds and both themes,
rather than infer correctness from source strings or an iframe load event.

The reviewed external n8n route previously returned 404 and SAMEORIGIN. A frontend fallback
does not repair a third-party route or override its frame policy. Missing provider setup and
uninstalled apps from the feature audit remain installation and configuration facts. No
deployment, provider credential change, external security-header weakening or production
session change is part of a local implementation. Shipping follows the repository's main and
release path after the operator authorizes push, PR and merge.
