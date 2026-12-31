# MSO frontend implementation contract

> Current reference for every agent and contributor changing a visible MSO surface.
> Applies to `frontend/svelte/` (Svelte 5 + Vite static UI), shared tokens in
> `frontend/svelte/src/styles.css`, and any native DOM surface under `lib/`.
> This is a required implementation and review contract, not a claim that every
> existing feature already meets every rule. Record adoption and evidence per
> changed feature.

The React/Next.js frontend (`frontend/slices/*`, `components/ui/*`, `ShellManifest`,
`<AppFrame>`, `app/globals.css`) no longer exists in this repository. `frontend/slices`
and `components/ui` are absent from `main`; do not write new code against them and do
not cite them in an implementation plan. Anything still referencing them is stale.

## Read before changing a feature

1. Read root `AGENTS.md` and `CLAUDE.md` for source, host, permissions and release rules.
2. Read [`DESIGN.md`](../DESIGN.md) for the established product direction and semantic tokens.
3. Read this contract and [`UI-UX-FOUNDATION.md`](./UI-UX-FOUNDATION.md) for shared layout and state.
4. Read the shell registry at
   [`frontend/svelte/src/lib/shell/shell-registry.ts`](../frontend/svelte/src/lib/shell/shell-registry.ts),
   the per-shell presentation profiles in
   [`shell-design.ts`](../frontend/svelte/src/lib/shell/shell-design.ts), and
   [`os-chrome.css`](../frontend/svelte/src/lib/shell/os-chrome.css). Preserve all five
   shell identities.
5. Read the feature's own module under `frontend/svelte/src/lib/<module>/` and find a
   working sibling implementation. [`SLICE-CATALOG.md`](./SLICE-CATALOG.md) is the
   feature inventory SSOT.
6. Follow [`ARCHITECTURE.md`](./ARCHITECTURE.md); run its ratchet before adding a seam.
7. Declare every directory under `frontend/svelte/src/lib/` in
   [`feature-contracts.ts`](../frontend/svelte/src/lib/feature-contracts.ts) and pass
   `bun run check:features`. For independently deployed features, see
   [`MODULAR-FEATURES.md`](./MODULAR-FEATURES.md).

For a whole-product request, inventory every registered feature before narrowing changes.
Mark each item as fixed, verified unchanged, configuration-blocked, or not yet verified.
A shared primitive improvement does not prove all consumer journeys were exercised.

## Measured surface (verify before quoting)

Counts below were read from the tree at the time of writing. `scripts/check-docs.mjs`
re-derives the module count and fails when `docs/SLICE-CATALOG.md` drifts, so treat the
marker in that file as the authority and re-count before quoting a new number.

| Surface | Count | Source |
|---|---|---|
| Feature modules under `frontend/svelte/src/lib/` | 25 directories | `readdirSync` in `scripts/check-docs.mjs` |
| Declared feature contracts | 25 (`frame` 20, `support` 2, `iframe` 2, `shell` 1) | `feature-contracts.ts` `surfaceKind` |
| Registered app IDs | 43 | `APP_SLUGS` in `shell-registry.ts` |
| Dock entries | 43 | `DOCK_APPS` in `shell-registry.ts` |
| Lazy window loaders | 43 | `LOADERS` in `LazyWindowBody.svelte` |
| Lazy modals | 5 (`palette`, `control`, `forceQuit`, `shortcuts`, `lock`) | `LAZY_MODAL_KEYS` in `lazy-modals-meta.ts` |
| Shell chromes | 5 (`macos`, `windows`, `dashboard`, `ios`, `android`) | `ChromeProfile` in `chrome-profile.ts` |
| Settings sections | 11 | `SETTINGS_SECTIONS` in `settings/settings-sections.ts` |

## Ownership: shell, feature, shared primitives

| Layer | Owns | Required seam |
|---|---|---|
| Shell | Platform chrome, work area, typography, window geometry, dock and navigation | `SHELL_DESIGN_PROFILES` entry keyed by `ChromeProfile`, `os-chrome.css`, `WindowFrame.svelte` |
| Feature | Content hierarchy, local override, loading/data/error state, feature actions | A component under `frontend/svelte/src/lib/<module>/` loaded through `LazyWindowBody` `LOADERS` |
| Shared primitives | Control geometry, semantic colour, focus, disabled/busy states, dialogs | `frontend/svelte/src/lib/shell/*.svelte` and the `:root` token sheet in `styles.css` |

There is no separate UI-kit package. The Svelte components under
`frontend/svelte/src/lib/shell/` (window frame, sheets, segmented controls, switches,
sliders, context menu, palette, notifications, lock screen, per-shell chrome) plus the
token sheet in `frontend/svelte/src/styles.css` are the shared layer. A new feature
reuses those; it does not spawn a second component library.

Do not fork API calls, validation, permission logic or durable state by operating system.
Mobile shells own feature navigation: one shell header, centered title, and the
established back/AI actions. Do not add a second competing mobile feature header.
Feature shells declare edge-to-edge surfaces through `edgeToEdgeApps` in
`SHELL_DESIGN_PROFILES` rather than each component re-deciding.

### Reuse across windows and within a feature

Use the narrowest existing owner. A second app using the same domain-independent
interaction is a reason to share it. Two layouts of the same app can reuse a
component inside their feature directory. An app-specific rule stays with its data.

| Need | Shared contract | Feature responsibility |
|---|---|---|
| Move a window | One keyed `WindowFrame` and `window-pointer.ts` own hit testing, capture, cancellation and geometry. | Mark safe toolbar gaps with `data-window-grip`. Keep row selection, move/upload decisions and drop destinations in Files. |
| Share the title row | On macOS with a fine pointer, the frame supplies controls, height and a single drag surface. | The direct feature root opts in via `data-window-layout`. Remove the marker when the layout is unavailable. |
| Navigate in a window | `LazyWindowBody` binds path, dirty and mobile navigation reports to one window ID. `MobileNavSink` accepts the title, back label and callback or null. | Files decides whether Back closes a preview or navigates up. Jellykit owns category paths. Settings owns section selection and its search query. Clear the mobile action when leaving the feature. |
| Search settings | Common controls provide focus, reset and input tokens. | `settings/SettingsSectionList.svelte` owns section filtering, IME-safe Enter and the three list presentations. Windows rail and Dashboard tabs retain their presentation. Files keeps folder search semantics. |

The public layout markers describe geometry. Shell selectors must not inspect
a feature's current section name, internal list, sidebar classes or private state.

- `finder` aligns the rail and controls with `--window-title-height` at 800 px
  and up. A rail button exposes `data-window-rail-toggle` and its existing
  `aria-expanded` state. The full toolbar keeps its own lower gap.
- `panel` joins the header with a visible side pane at 840 px and up.
  Assistant, Processes and Devices decide whether their own pane is present.
- `form` reserves the title height for a compact desktop form.
  `data-window-show-title` asks for the shell title when the picker hides the detail.
  The feature styles its own form, focus order, scrolling and gutters.

## Layout, padding and responsiveness

- Choose app presentation once with `designProfileFor` in `shell/shell-design.ts`.
  macOS uses compact sidebars, Windows uses command rows and rails, iOS pushes
  detail views with Back, Android uses lists with touch actions and Dashboard
  uses dense tabs. Share controllers, data, permissions and commands across them.
- Register every launcher in `WINDOW_ROLES`. Utility, inventory, workspace and canvas
  define initial desktop geometry only. Restore existing windows without resizing.
  On narrow windows, respond to `@container feature`, including on a large desktop.
  Keep primary actions visible. Move secondary actions into reachable rows or menus.
  Keep local scroll and zoom on canvases, editors and wide tables.
- Inherit theme colors from `styles.css`. `shell/feature-surface.css` supplies
  `--feature-gap`, `--feature-sidebar-width`, `--feature-panel`,
  `--feature-panel-radius` and `--ui-control-padding` per OS. Respect
  `--ui-control-height` (44px minimum on iOS, 48px on Android) for touch actions.
- Sidebar and rail widths belong to the shell. Compose the shell chrome component; do not
  restate a shell width inside a feature.
- Use semantic spacing, type and colour tokens. New literal values need a
  feature-specific reason; do not add another global scale, and do not scatter OS checks
  through feature components.
- Edge-to-edge features (terminal, editors, canvases, Files) are declared in `EDGE_APPS`
  (`shell-design.ts:40`), together with Settings and Integrations, which own their
  shell-matched outer padding. Everything else renders inside the padded window body.
- Adapt to the **feature container**, including a narrow desktop window. `MOBILE_VIEWPORT_MAX_PX`
  (`chrome-profile.ts:11`, `640`) decides the shell surface, not the feature layout.
  A phone screen (`isPhoneScreen`) keeps the mobile surface in landscape.
  Viewport width alone cannot decide whether a feature sidebar is inline or a drawer.
- Constrain flex and grid children with `min-width:0` and `min-height:0` where necessary.
  Assign one intentional scroll owner per region; avoid clipped controls and accidental
  nested scroll.
- Long names, URLs, translated copy and real empty data must wrap or truncate with a way to
  recover the full value. Essential actions cannot disappear offscreen.
- Respect mobile safe areas, portrait and landscape, software keyboard, touch and larger
  text. A canvas may scroll internally; the whole document must not acquire accidental
  overflow.
- Touch targets must be at least 44 CSS px. `IosHomeScreen.svelte` and `AndroidShell.svelte`
  already carry 44 and 48 px floors in their mobile action rows; do not shrink a tap target
  to preserve a desktop row on a phone.
- Preserve intended window geometry (`preferredRect` intent) separately from constrained
  rendered geometry. `window-store.ts` keeps `x/y/w/h` plus `prevRect` through
  snap and maximize; resizing the viewport must not permanently overwrite the user's
  position or size.

## State and asynchronous work

- Name the owner and lifetime of state: local interaction, exact window, URL, persisted
  user preference, durable feature record, or server response. Do not conflate these
  identities.
- Use the exact-window ephemeral store in
  [`window-feature-state.ts`](../frontend/svelte/src/lib/shell/window-feature-state.ts) when
  state must survive shell remounts:
  `getWinState(winId, key, fallback)` and `setWinState(winId, key, value)`. The map is keyed
  by window ID, so desktop, Dashboard, iOS and Android mounts read the same bucket, and
  `clearWinState` prunes it on window close. Closing the window clears the state; a
  browser reload does not imply unsaved drafts are durable.
  Adopters include `editor/CodeEditorApp.svelte` (`editor.draft`),
  `files/FilesManager.svelte` and `files/files-mount.ts` (`files.draft`) and
  `settings/SettingsApp.svelte` (`settings.section`), plus eight more modules; run
  `rg -l "getWinState|setWinState" frontend/svelte/src/lib` for the current list. Most
  feature state is still local `$state`; this contract does not claim a whole-product
  migration.
- Use Svelte 5 runes for reactivity: `$state` for mutable local state, `$derived` and
  `$derived.by` for computed values, `$effect` for DOM and lifecycle synchronisation,
  `$props` for inputs. Do not reintroduce stores, subscriptions or manual dirty flags for
  what a rune expresses.
- Use the existing feature API module for durable data (`*-api.ts` inside the module). Do
  not persist secrets in `localStorage`, duplicate a second store, or store sensitive data
  merely to preserve a visual state. Unsubmitted credential form drafts may use the
  exact-window memory store as operational input. Clear them on save, discard, confirmed
  navigation and window close, and clear sensitive drafts on sign-out or loss of Owner
  privilege. They must never enter saved layouts, inspector payloads, URLs, logs or
  preference synchronisation.
- Persisted preferences go through a dedicated store module, not a raw key. The shell
  preference store owns `sv:shell` (`shell-prefs-store.ts:35`) with validation, legacy-shape
  recovery and a guarded accessor; the desktop icon arrangement uses
  `mso:desktop-icon-order` through `desktop-icons-data.ts`, normalized to a deduplicated
  array of known app ids and treated as device-local, never synced; appearance preferences
  use `mso.shell.accent`, `mso.shell.boldText` and `mso.shell.textSize` through the try/catch
  helpers in `WorkspaceRoot.svelte`. The ratchet `rawLocalStorageSlices` currently allows 2
  and measures 1; do not raise it.
- Layout persistence uses `serializeLayout` / `hydrateLayout` (version 1 in
  `window-store.ts:334-338`). Invalid geometry, duplicate IDs and unsafe keys
  (`__proto__`, `constructor`, `prototype`) are discarded per entry. Storage quota and
  private-mode failures are nonfatal.
- Drafts need explicit save and discard behaviour plus an unsaved-change guard at the
  relevant close, route, record and reload boundaries. State from one window or owner
  cannot bleed into another.
- Abort superseded requests and unmounted effects, or ignore results with a
  sequence/identity guard. Changing selected owner, provider or project must not display a
  late result for the old one. `AbortController` plus an aborted-signal check before
  assignment is the established pattern (`runtime-apps/T3Workspace.svelte`, n8n, Integrations).
- Prevent duplicate writes, show pending feedback, handle rejection and restore retry
  controls. Optimistic updates need a defined rollback. A completed request must update the
  canonical state.
- Distinguish initial loading, empty data, no filter matches, error, unavailable service and
  permission denied. A timeout or iframe load event alone is not successful readiness.
- URL and deep-link restoration must wait for asynchronous feature registration. Keep the
  existing History API contract in `stateToUrl` / `urlToApp`; do not force full shell
  remounts for focus.

## Actions, menus, forms and copy

- Every visible interactive control must perform its stated action. No placeholder buttons,
  fabricated measurements, false success, invented security claims, or demo data presented
  as live.
- Use icons for familiar repeated utilities such as reveal, copy, delete and overflow. Give
  icon-only controls a precise accessible name and tooltip. Decorative SVGs are hidden from
  AT.
- Keep text for primary and unfamiliar actions and for dropdown items; leading icons aid
  scanning. Dropdown triggers expose open and closed state. Preserve keyboard opening,
  Escape, outside close and focus return. Do not claim ARIA menu semantics without
  implementing its keyboard model.
- Reveal and copy secrets only after a human action. Keep Copy masked, provide feedback and
  discard temporary values on hide, timeout or failure. Never put secret values in labels,
  logs or URLs.
- Destructive actions keep the established confirmation, exact target and permission check.
  Cancel restores focus to that target or the closed trigger, not an arbitrary matching icon.
  The Files manager's inline two-step confirm (`confirmDeleteName` in
  `files/FilesManager.svelte`) is the shipped pattern; do not replace it with
  `window.confirm`. The `rawConfirmCalls` ratchet ceiling is 0 (strict zero-tolerance).
- Forms have associated labels, field-specific errors, useful validation and predictable
  submit behaviour. Explain disabled or unavailable actions when the reason is not obvious.
- Use plain, task-specific copy. No user-visible em dash. Empty and failure states offer a
  real recovery action where the feature can provide one.
- UI filtering is not authorization. Preserve server role checks and fail-closed
  permissions. `visibleDockApps(role)` hides Owner-only dock entries, but hiding is a
  convenience, not the control: the API route still enforces the role. Do not weaken
  iframe, origin, filesystem or service policy to make a preview appear successful.
- A frame is only for a page MSO cannot render itself (a third-party app, the Camoufox
  viewer, an untrusted package preview, the browser PDF viewer). MSO's own screens are Svelte.
  Use `shell/EmbeddedFrame.svelte` with a named policy from `shell/frame-policy.ts`; never
  write `<iframe>` or a `sandbox` string in a feature. `check:architecture` gates this as
  `rawIframeElements` (0), and gates component size as `svelteOver500` and `svelteOver800`.

## Accessibility, theme and motion

- Both shipped themes use semantic colours and WCAG AA text contrast. Run
  `node scripts/check-contrast.mjs`, and also inspect the rendered composition, since token
  checks alone cannot prove every overlap.
- Support keyboard-only navigation, visible focus, meaningful headings and landmarks, and
  labels. Dialog and drawer focus is contained while open; background regions are inert where
  appropriate.
- Use the correct native element before adding ARIA. Announce asynchronous status without
  repeatedly stealing focus. Status must not depend only on colour or an unlabeled icon.
- Respect reduced motion, touch input and larger text. Accessibility switches are real DOM
  attributes on `:root`: `data-reduce-glass`, `data-high-contrast`, `data-reduced-motion`,
  `data-bold-text`, plus the `prefers-color-scheme` and `prefers-reduced-motion` media
  queries in `styles.css`. Avoid motion that changes the effective layout measurement or
  blocks access to a control during an animation.
- Loading and skeleton states preserve meaningful hierarchy without masquerading as real
  data.

## Feature-specific acceptance

The same contract applies to every family below; use the catalog for exact feature ownership.

| Feature family | Additional journey to verify |
|---|---|
| Files, terminal, code and host tools | Selection/path/session identity, resize, scroll, keyboard, permission failure and real error recovery |
| Assistant, channels, agents, managed runtimes | Conversation/turn identity, stream cancellation, activity state, reconnect and unavailable runtime |
| Workflows, Organization, Memory and canvas/media editors | Draft/save/discard, selection, canvas bounds, filters, undo where supported and reload boundaries |
| Settings, Integrations and infrastructure | Owner/project scope, input validation, pending/error state, secrets, confirmation and long menus |
| Browser, n8n and external/connected apps | Ready handshake, denied embedding, failed route, reload, external-open fallback and origin isolation |
| Store, Create, Quicklinks, Docs and pickers | Empty/search/no-match, valid navigation, real action completion and focus return |
| Shell, authentication and lock surfaces | Five-shell transitions, deep links, locked privacy, safe areas, portals and restored/minimized windows |

## Verification and definition of done

1. Reproduce the original problem; preserve the first error or screenshot and identify the real
   repository and runtime. Choose the smallest authoritative reversible fix.
2. Add behaviour tests for state or interaction regressions. The Svelte suite runs with
   `node --experimental-strip-types --test tests/*.test.ts` plus the browser journeys
   listed under `test:browser` in `frontend/svelte/package.json`. Do not add tests that only
   mirror cosmetic markup. Wire important journeys into existing mandatory gates.
3. Inspect the actual frontend using synthetic fixtures for sensitive writes. Follow the
   operator's chosen design and browser tools. When pen.dev MCP and Browser are requested, use
   those surfaces; do not take over the native desktop. Keep source edits in the authorized
   checkout.
4. For changed shared layout or state, inspect all five shells and both themes. For local
   feature changes, inspect the affected shell contexts plus representative desktop, narrow
   window and mobile sizes. Record exact sizes, larger-text checks and keyboard behaviour.
   Continuous CSS support is the goal; finite samples are not proof of every possible
   resolution or real device.
5. Check loading, empty, no-match, error, permission, pending and success states that apply.
   Include a route or reload round trip when the changed state promises to survive it.
6. Run targeted tests, plus the architecture, docs, features and contrast gates, and the
   repository-required full local, security and remote checks on the exact committed SHA. A
   build pass alone is insufficient.
7. In the PR and final report include: feature and owner, before and after, affected layers,
   state lifetime, shell/theme/viewport evidence, test results, untested paths, external
   configuration limits and deployed SHA if released. Mark blocked or unverified items
   honestly; do not call them fixed.
8. Ship through the canonical main and release path in root instructions. Preserve rollback
   and verify runtime health plus the actual user journey before claiming a deployed fix.

### What `bun run check:features` enforces

`scripts/check-features.mjs` compares the real directories under `frontend/svelte/src/lib/`
against `feature-contracts.ts` and fails on a missing contract or an orphan contract entry.
It computes and gates all ten ratchets in `feature.boundaries.json`: `slicesMissingContract`,
`orphanContractEntries`, `slicesWithoutBarrel` (cross-module deep imports bypassing barrels),
`slicesWithoutTests` (feature modules without test coverage), `frameSlicesWithoutAppFrame`
(shell reachability for `frame` surfaces), `rawConfirmCalls` (0 ceiling), `rawLocalStorageSlices`
(2 ceiling), `minifiedProductionFiles` (70 ceiling), `fixedRadiusDeclarations` and
`pixelFontSizeDeclarations`. The last two count fixed corner radii (not a token, pill,
circle or reset) and `px` font sizes in every feature module except `shell`; on failure the
script prints the count per module. Replace them with `--ui-control-radius`,
`--feature-panel-radius`, `--feature-type` or `em`, then lower the ceiling in the same PR.

The checker resolves relative and `$lib` paths with the architecture import resolver.
The shell is the composition root. A sibling consumes public files at a module's root.
The checker rejects each direct import into a non-support module's private subtree,
including when another file imports a valid root entry or an unused index exists.
The historical ratchet remains visible separately. Use explicit imports for lazy
components so the check can trace them. Computed module names require manual review.

### Evidence row for each feature in a whole-product audit

| Feature / catalog entry | Observed problem | Shared/local change | Shell/theme/size journey | Result and limit |
|---|---|---|---|---|
| Exact feature name | Concrete error or screenshot | Owning layer and file | Named interactions and sample dimensions | Fixed / verified unchanged / configuration-blocked / not verified |

A rule exception must identify the rule, concrete reason, affected consumers and proof. If it
conflicts with a task or root policy, name the conflict and ask; do not silently change the rule.
