# DESIGN.md

Dial: ENERGY 1 / RHYTHM 2 / MOTION 2

Design direction source for MSO (antislop R-37). Every value below is transcribed from code
that ships in this repository. Each claim cites the file it came from. Where the repository
does not decide a field, the line says `UNSET` and names the missing decision.

Scope note: the shipped cockpit is the Svelte 5 static UI under `frontend/svelte/src/`. Its
stylesheet is `frontend/svelte/src/styles.css` imported once by
`frontend/svelte/src/lib/shell/WorkspaceRoot.svelte`, plus per-shell chrome in
`frontend/svelte/src/lib/shell/os-chrome.css`. Legacy `app/globals.css` has been retired
and deleted; `scripts/check-contrast.mjs` scans `frontend/svelte/src/styles.css` directly.

## 1. Identity

MSO is a mobile-first web cockpit for a headless VPS, reached from any browser. The audience
is the operator of that machine: one person who needs terminal, files, monitor, browser and
service control in one surface. The core visual metaphor is desktop OS chrome drawn over a
web app: windows, a dock or taskbar, a menu bar, Spotlight, Control Center, a lock screen.
The chrome is decoration in service of a utility. It is identity, not slop, because the
product states it explicitly in `CLAUDE.md`:

> Mobile-first web cockpit for a headless VPS, from any browser. Desktop-style UI
> metaphor over a vertical-slice stack; value is utility (terminal/files/monitor/
> browser), not an OS.

Five shell presentations are registered in `frontend/svelte/src/lib/shell/chrome-profile.ts`
(`ChromeProfile = "macos" | "windows" | "dashboard" | "ios" | "android"`), with per-shell
presentation profiles in `frontend/svelte/src/lib/shell/shell-design.ts`
(`SHELL_DESIGN_PROFILES`), independent desktop and mobile defaults
`{ desktop: "macos", mobile: "ios", override: "auto" }` in
`frontend/svelte/src/lib/shell/shell-prefs-store.ts:39-44`, and shell chrome styling in
`frontend/svelte/src/lib/shell/os-chrome.css`. Shared behaviour, per-shell presentation:
see `docs/FRONTEND-CONTRACT.md`.

The mobile boundary is `MOBILE_VIEWPORT_MAX_PX = 640` (`chrome-profile.ts:11`). A phone (coarse
pointer, shorter screen side up to 500px) stays on the mobile surface when it is rotated.

## 2. Palette

### Default state: no preset

The shipped default is NOT a registry preset. `lib/appearance/types.ts` sets `preset: null`
in `TWEAK_DEFAULTS`, and the stock tokens a visitor sees come from
`frontend/svelte/src/styles.css:1-186`, which declares three blocks: light at `:root`
(line 1), `prefers-color-scheme: dark` (line 50), explicit `[data-theme="dark"]` (line 97) and
explicit `[data-theme="light"]` (line 143).

Stock core colours, read from `frontend/svelte/src/styles.css`:

| Token | Light | Dark | Line |
|---|---|---|---|
| `--surface` / `--bg` | `#f2f2f7` / `#ffffff` | `#1c1c1e` / `#1c1c1e` | `:23`, `:72`, `:119` |
| `--text` | `#1c1c1e` | `#f2f2f5` | `:32`, `:81`, `:128` |
| `--muted` | `#52525b` | `#b4b4c0` | `:33`, `:82`, `:129` |
| `--accent` / `--tint` | `#1f6df0` | `#0a84ff` | `:35`, `:20` / `:84`, `:69` |
| `--accent-text` | `#ffffff` | `#0b0b0f` | `:36` / `:85` |
| `--card` | `#ffffff` | `#1c1c1e` | `:6`, `:103` |
| `--panel` / `--window-bg` | `rgba(252,252,254,0.86)` / `rgba(252,252,254,0.94)` | `rgba(34,34,40,0.86)` / `rgba(28,28,30,0.94)` | `:24`, `:26` / `:73`, `:75` |
| `--border` / `--sep` | `rgba(60,60,67,0.16)` | `rgba(255,255,255,0.13)` / `rgba(255,255,255,0.1)` | `:34`, `:10` / `:83`, `:106` |
| `--label2` | `rgba(60,60,67,0.6)` | `rgba(235,235,245,0.6)` | `:8`, `:57`, `:104` |

Light accent is `#1f6df0` with `#ffffff` ink; dark accent is `#0a84ff` with `#0b0b0f` ink
(5.39:1 WCAG AA contrast). The earlier `#3b82f6` dark value is gone from this sheet.

### Reference preset: modern-minimal

`modern-minimal` is registry item 0 in `lib/appearance/presets/registry-data.json`. It is
selectable, not default. Values as stored in the JSON:

| Token | Light | Dark |
|---|---|---|
| `--background` | `oklch(1.00 0 0)` | `oklch(0.20 0 0)` |
| `--foreground` | `oklch(0.32 0 0)` | `oklch(0.92 0 0)` |
| `--primary` | `oklch(0.56 0.19 259.81)` | `oklch(0.56 0.19 259.81)` |
| `--accent` | `oklch(0.95 0.03 236.82)` | `oklch(0.38 0.14 265.52)` |
| `--card` | `oklch(1.00 0 0)` | `oklch(0.27 0 0)` |
| `--border` | `oklch(0.93 0.01 264.53)` | `oklch(0.37 0 0)` |

The legacy React preset applicator (`lib/appearance/presets/apply.ts`) has been removed.
The live preset path is `frontend/svelte/src/lib/settings/theme-presets.ts`, which writes a
`<style>` block into the document head from `buildThemePresetCss` and injects only these
eleven variables: `--surface`, `--panel-solid`, `--panel`, `--window-bg`, `--window-head`,
`--glass-card`, `--text`, `--muted`, `--border`, `--accent`, `--accent-text`. Everything
else keeps its stock value.

There are two preset catalogues in the repository and they are not the same list:

| Catalogue | Entries | Grouping | Consumed by |
|---|---|---|---|
| `lib/appearance/presets/registry-data.json` | 36 | upstream tweakcn palette data | `scripts/check-contrast.mjs`, `lib/resources/report.ts` |
| `frontend/svelte/src/lib/settings/theme-preset-*.ts` | 29 | Refined 8, Bold 5, Warm 5, Artistic 4, Dark & Moody 7 | `ThemePresetGallery.svelte` in Settings |

The gallery the user actually browses is the 29-entry Svelte catalogue. Quoting "36 presets"
as what the picker shows is wrong; 36 is the contrast-gate and registry-data count.

### Core colour count against R-29

Core set is 2 neutrals plus 1 accent: surface, text, `#1f6df0`. That respects the cap of 2 to
3 core colours plus one accent. Four semantic status colours sit outside that set and are not
decorative: `--danger: #d70015`, `--warn: #92400e`, `--ok: #166534`, each with a `-bg`
companion (`styles.css:37-42`, dark at `:86-91`, explicit-light at `:133-138`). Stated plainly:
the product ships 3 core colours, 3 semantic status colours with tinted backgrounds, and two
preset catalogues that each carry their own full palette. Per-screen restraint is a picker
choice, not an enforced limit.

## 3. Typography

Two families are real in chrome, from `frontend/svelte/src/styles.css:45-46`:

| Token | Stock value |
|---|---|
| `--font-sans` | `-apple-system, "SF Pro Text", BlinkMacSystemFont, "Helvetica Neue", system-ui, sans-serif` |
| `--font-mono` | `ui-monospace, "SF Mono", Menlo, Consolas, monospace` |
| `--font-serif` (registry only) | not defined in `styles.css`; `Source Serif 4, serif` in the preset registry |

What each is for, based on actual usage:

- **Mono** is for terminal, code, paths, build SHA badges and numeric readouts. In the Svelte
  tree, `var(--font-mono)` is used 71 times: editor file explorer
  (`editor/FileExplorerSidebar.svelte`), media readouts (`media/MediaPlayback.svelte`,
  `media/MediaToolbar.svelte`, `media/IconPickerPanel.svelte`), create-app manifest surfaces
  (`create-app/AppDraftForm.svelte`, `create-app/ShellAppRegistry.svelte`) and the editor
  gutter. It is not used for general chrome labels.
- **Sans** is the chrome and app-content face: `html, body { font-family: var(--font-sans) }`
  (`styles.css:232`), with per-shell overrides in `os-chrome.css`.
- **Serif** is declared by the preset registry but appears in zero Svelte chrome or app
  surfaces. A repo search for `font-serif` in `frontend/svelte/src/` returns nothing.
  Purpose: `UNSET`. The missing decision is whether serif is a design element at all, or dead
  registry payload inherited from tweakcn. Owner decision, not an agent guess.

Type scale, owned centrally in `frontend/svelte/src/styles.css` (`:root`) and specialized per
shell in `frontend/svelte/src/lib/shell/feature-surface.css` (`--type-large-title`,
`--type-title-1` through `--type-title-3`, `--type-headline`, `--type-body`, `--type-callout`,
`--type-subhead`, `--type-footnote`, `--type-caption-1`, `--type-caption-2`, `--type-micro`,
`--type-window-title`, `--type-toolbar`, `--lh-*`, `--track-*`, `--weight-*`):

```
h1, h2      var(--type-title-2) / var(--weight-semibold) / var(--track-tight)
h3          var(--type-title-3)
body        var(--ui-control-height) control floor; per-shell --type-body / --lh-body / --track-body
dt          var(--type-caption-2) uppercase, letter-spacing var(--track-caps)
badge       var(--type-caption-2) / var(--weight-semibold) / var(--track-caps) uppercase
```

macOS (`--type-body` 13px / `calc(16 / 13)`, `--type-large-title` 26px) and iOS/iPadOS
(`--type-body` 17px / `calc(22 / 17)` / `-0.0253em`, `--type-large-title` 34px) follow the
verified Apple Community reference scales, while Windows, Android and Dashboard declare their
own platform-matched steps under the same token names. Non-shell feature modules now hold 0
raw `px` font-size declarations (`pixelFontSizeDeclarations: 0` in `feature.boundaries.json`).

## 4. Radius and elevation

Radius has no global token in the shipped sheet: `--radius` does not exist in
`frontend/svelte/src/styles.css`. Inside a window, `shell/feature-surface.css` sets two
per-shell radius tokens, `--ui-control-radius` (macOS 0.4375rem, Windows and Dashboard
0.25rem, iOS 0.625rem, Android 0.75rem) and `--feature-panel-radius`. Feature modules
still hold 334 fixed radii that ignore them (measured 2026-12-21, pills, circles and resets
excluded), counted by `fixedRadiusDeclarations` in `scripts/check-features.mjs`, which may
only go down. The recurring values in the global sheet are:

```
0.375rem  (buttons, inputs, cards)     styles.css:271
0.3rem    (compact rows)               styles.css:330
0.5rem    (panels, feedback blocks)    styles.css:379, :419
0.625rem  (windows)                    styles.css:452
0.875rem  (large surfaces)             styles.css:399
999px     (pills, badges)              styles.css:409
```

App icons are not a CSS radius at all: `shell/app-icons.ts:148` builds an inline SVG squircle
`data:` URI (`squircleIconDataUri`), so an app without a `.webp` asset still gets a
squircle rather than a monogram box. There is no `22%` radius token in the shipped sheet.

Per-shell shape differences live in
`frontend/svelte/src/lib/shell/os-chrome.css` and the per-shell chrome components
(macOS rounded windows, Windows crisper corners, Android circular Material shapes, Dashboard
flat tiled panels, iOS and Android mobile sheets).

Elevation is two named shadows, not a numeric scale (`styles.css:43-44` light, `:97-98` and
`:146-147` dark):

```
--shadow-win: 0 32px 96px var(--glass-shadow), 0 10px 28px -10px rgba(0,0,0,0.22)
--shadow-pop: inset 0 0.5px 0 var(--glass-hi), 0 14px 44px var(--glass-shadow)
```

Containers separate by fill and that drop shadow. The resting hairline ring is not part of
the token. High contrast mode puts a 1.5px stroke back on `--shadow-win`, `--shadow-pop`,
and the shared container selectors.

Usage across `frontend/svelte/src/` stays structural: **13** `--shadow-win` references and
**26** `--shadow-pop` references for windows, menus and modals. Depth is doing structural work
(a window sits above a desktop), not decoration.

Glass is a token, not a per-component choice: `--blur: 26px` in
`frontend/svelte/src/styles.css:19` (light), `:68` and `:115` (both dark blocks), collapsing to
`--blur: 0px` and `backdrop-filter: none !important` under `:root[data-reduce-glass="true"]`
(`styles.css:466-501`).

## 5. The three dials

Dial: ENERGY 1 / RHYTHM 2 / MOTION 2

**ENERGY 1.** Colour is neutral with one functional accent. Accent is reserved for selection,
focus, active controls and primary actions (`--accent: #1f6df0` light / `#0a84ff` dark at
`styles.css:35`, `:84`), while high-contrast mode strengthens borders and secondary text under
`:root[data-high-contrast="true"]` (`styles.css:503-546`). Dashboard remains a dense neutral
graphite surface without decorative gradients or glow.

**RHYTHM 2.** The five shells visibly differ in their own rhythm profiles rather than sharing
one scale. `frontend/svelte/src/lib/shell/shell-design.ts:40-91` (`SHELL_DESIGN_PROFILES`)
assigns `density: "comfortable"` to `ios` and `android`, `"compact"` to `macos` and
`windows`, and `"dense"` to `dashboard`, paired with per-shell `settingsNavigation`
(`macos-sidebar`, `windows-rail`, `ios-stack`, `android-list`, `dashboard-tabs`) and
`filesVariant` (`finder`, `explorer`, `ios-files`, `android-files`, `dashboard`). Shared
feature code, per-shell presentation.

**MOTION 2.** The shell animates state transitions. CSS handles window entry, dock bounce,
toast entry, Control Center, sheets and backdrop fade. For a single floating window on
macOS or Windows, `frontend/svelte/src/lib/shell/genie-motion.ts` moves a temporary
browser snapshot into the measured Dock or taskbar slot in 530 ms. Restore reverses
the path in 420 ms. Keep state changes synchronous and the remaining desktop interactive.
Skip this effect for reduced motion (system or MSO), unsupported browsers, unavailable
targets and bulk changes. The mobile and Dashboard shells keep their own navigation.

## 6. What this product is NOT

- Not a marketing landing page. The root and catch-all routes serve the OS shell directly:
  `frontend/svelte/src/routes/+page.svelte` and
  `frontend/svelte/src/routes/[...slug]/+page.svelte` render `WorkspaceRoot.svelte`, with
  `export const ssr = false` in `routes/+layout.ts`. The only other server HTML surfaces are
  OAuth consent (`app/oauth/authorize/route.ts`) and integration embeds (`app/integrations/`).
  There is no hero, pricing grid or feature-tour route.
- No invented metrics or vanity counters. Operational numbers come from the host
  (`/api/v1/sys/*` backed by `lib/host/` or Rust native metrics). When running in offline demo
  mode (`frontend/svelte/src/lib/demo/demo-adapter.ts`), `DemoBanner.svelte` explicitly labels
  the workspace as offline synthetic data so demo figures are never mistaken for live host
  telemetry.
- No testimonial, logo-wall or pricing-tier sections. There is no billing surface and no
  third-party social proof in the shell; the value is a terminal, a file manager, a monitor
  and a browser over one VPS.
- No gradient-as-brand. Backdrops are wallpapers
  (`frontend/svelte/src/lib/shell/wallpaper-store.ts`) with OS-matched fallbacks, and Dashboard
  renders no wallpaper photo so data panels stay readable; identity comes from chrome
  geometry, not a colour wash.
- No second design system per feature. Cross-shell behaviour is shared and only presentation
  varies via `SHELL_DESIGN_PROFILES` (`docs/FRONTEND-CONTRACT.md`).
- No decorative accent spread. Accent marks selection, focus, primary action and status.

## 7. Known gaps

Honest list. None of these are fixed here; this file only records them.

1. **Two preset catalogues differ in count.** 36 registry entries in
   `lib/appearance/presets/registry-data.json` against 29 picker entries in
   `frontend/svelte/src/lib/settings/theme-preset-*.ts`. The live gallery is the 29-entry
   Svelte list; extending `check-contrast.mjs` to scan the 29 Svelte preset modules in
   addition to `frontend/svelte/src/styles.css` and `registry-data.json` remains follow-up.
2. **Glass count exceeds R-10.** `backdrop-filter` appears in 27 files (161 occurrences,
   including `-webkit-` vendor lines and explicit `backdrop-filter: none` resets) under
   `frontend/svelte/src/`; 26 of those occurrences are in `os-chrome.css` alone. R-10 caps
   glassmorphism at 1 to 2 simultaneous elements per screen. Most uses are transient or
   mutually exclusive shell tiers (dock, menu bar, lock screen, Control Center, context
   menus), and `:root[data-reduce-glass="true"]` disables all blur globally, but a
   per-screen simultaneous audit is still outstanding.
3. **Serif is unused.** The preset registry declares `font-serif`; no Svelte chrome or app
   surface consumes it. Either it becomes a real type role or the dead token should be
   dropped. Owner decision, recorded as `UNSET` in §3.
4. **Preset elevation tokens are inert.** `shadow-*` values ship per preset in
   `lib/appearance/presets/registry-data.json`, and `settings/theme-presets.ts` does not
   inject them. `--shadow-win` and `--shadow-pop` stay at their stock values under every
   preset. Current behaviour is consistent (one elevation language), but the registry data is
   misleading.
5. **Feature radius and pixel font-size ratchets reached zero.** All 25 non-shell feature
   modules now use `--ui-control-radius`, `--feature-panel-radius`, `--command-radius`,
   `--touch-group-radius`, and the shared `--type-*` semantic tokens
   (`fixedRadiusDeclarations: 0`, `pixelFontSizeDeclarations: 0` in
   `feature.boundaries.json`). Remaining shell-internal pixel values inside `lib/shell/` stay
   platform-owned and outside the feature ratchet.
6. **Dashboard lacks a fixed spacing base beyond `--feature-gap`.** Its profile declares
   `density: "dense"`, `--shell-font`, `--shell-dur`, `--shell-ease`, and `--feature-gap: 0.5rem`,
   while individual preset entries do not override spacing.
7. **Legacy literal `rem` values remain in feature stylesheets.** Semantic `--type-*` defaults
   now live in `styles.css` with per-shell specialization in `shell/feature-surface.css`, and
   `--feature-type` / `--feature-command-type` remain supported aliases while older feature rules
   incrementally adopt the new semantic roles.

Enforced quality bar that is real and not aspirational: `node scripts/check-contrast.mjs`
fails the build on any WCAG AA (4.5:1) regression across 4 pairs (`text`, `muted text`,
`primary button`, `destructive`) in all 36 registry presets × 2 modes plus
`frontend/svelte/src/styles.css` (light, system dark, and explicit `[data-theme="dark"]`),
and it runs in `scripts/gates.sh` and the root `check` script. Current verified run: 36
presets × 2 modes + `frontend/svelte/src/styles.css` scanned, 0 failures light, 0 failures
dark.
