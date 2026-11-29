# Svelte implementation and cutover plan

Status: implementation restarted on 2026-11-09 at the owner's request, expanded on 2026-11-21 to
the **hybrid Svelte 5 static UI + Rust shell track** (see [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md)),
completed full Next.js removal on **2026-11-23**, updated on **2026-11-24** with OS shell
restoration, `public/` asset packaging SSOT, build SHA/mode identity and offline mock demo
mode, and corrected on 2026-11-29 against the actual tree. Deliver tested, reviewed
increments to main; do not wait for the full rewrite to integrate completed work. This
supersedes the paused product decision in `docs/archive/MSO-MIGRATION.md`, not its measurements.

Every count in this file was re-read from the tree on 2026-11-29. Where a claim is now only
partially true, the row says so instead of carrying a "Complete" label.

## Overall progress snapshot (2026-11-29)

Formula-based milestone progress (see [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md) for full weights):

- **Svelte Static Frontend Track:** **~96.0%** (**Inc. 1-4 = 100%**, Next.js removed 2026-11-23, **Inc. 5 = 70%** with asset SSOT, build identity, Settings/Files restoration across five shells, and offline demo mode).
- **Registered surface:** **34 app IDs** in `APP_SLUGS` (`frontend/svelte/src/lib/shell/shell-registry.ts`) and **34 loaders** in `LazyWindowBody.svelte`; **23 feature modules** (`frontend/svelte/src/lib/` directory count, enforced by `scripts/check-docs.mjs`); **5 / 5 OS chromes** (`macos`, `windows`, `dashboard`, `ios`, `android`); **5 on-demand `LazyModals`** (`palette`, `control`, `forceQuit`, `shortcuts`, `lock`); iOS PWA standalone manifest and safe-area insets.
- **Rust Shell Track:** **84.5%** (**R0 = 100%**, **R1 = 50%**, **R2 = 100%**, **R3 = 85%** [`/healthz`, SSE, WS, automated cutover drill; 91 proxied `/api` routes + 4 route families + `/oauth/authorize`], **R4 = 100%** [`--native-metrics` + `--native-fs-root`]).
- **Backend HTTP Runtime:** zero-Next Web Fetch router (`scripts/server.mjs` + `lib/http/router.ts`, including `/sw.js -> /api/sw` rewrite) serving `app/api/**` and `app/mcp/**` handlers plus `frontend/svelte/build`.
- **Test surface:** **77** unit test files in `frontend/svelte/tests/*.test.ts` plus **3** Chromium journeys (`creative-image-editor.browser.mjs`, `creative-reel-editor.browser.mjs`, `t3-workspace.browser.mjs`).

Correction against earlier revisions of this file: the app-ID count was previously written
as 33. `APP_SLUGS`, `DOCK_APPS` and `LOADERS` each hold exactly 34 entries, `t3` included.
The module count was previously written as "22 core + 1 demo". The directory count under
`frontend/svelte/src/lib/` is 23, and `feature-contracts.ts` declares 23 surfaces (`frame`
18, `support` 2, `iframe` 2, `shell` 1). Earlier text in this file also described "4-tab
Settings"; `SECTIONS` in `settings/settings-sections.ts` now declares eleven (`a2a` restored).

## Asset packaging SSOT (`public/` -> `frontend/svelte/build/`)

`public/` at repository root is the single source of truth for static wallpapers, app icons,
branding, demo media and PWA icons. Packaging is owned by
`frontend/svelte/tooling/public-assets.mjs` and wired into `frontend/svelte/vite.config.js`:

- **Packaged entries (`PUBLIC_ASSET_ENTRIES`):** `wallpapers`, `app-icons`, `brand`,
  `demo-media`, `icon.svg`, `icon-maskable.svg`.
- **Dev server (`vite dev`):** `msoPublicAssetsPlugin.configureServer` serves matching files
  directly from `public/` while bypassing reserved backend prefixes (`/api`, `/_next`, `/mcp`,
  `/oauth`, `/.well-known`, `/a2a`).
- **Static build (`vite build`):** `createMsoStaticAdapter` and `closeBundle` invoke
  `syncPublicAssets(PUBLIC_DIR, BUILD_DIR, meta)` so every build outputs a self-contained
  `frontend/svelte/build/` tree with all public assets and `build-meta.json`.
- **Preview server (`vite preview`):** `msoPublicAssetsPlugin.configurePreviewServer` serves
  files from `frontend/svelte/build/`, returns strict `404 text/plain` for missing extensioned
  assets (preventing HTML MIME fallback for missing `.webp` or `.js` files), and falls back
  extensionless deep-link paths (e.g. `/settings`, `/files`) to `index.html`.

## Build SHA and mode identity

Every Svelte build stamps verifiable build identity in two places
(`frontend/svelte/vite.config.js` and `frontend/svelte/tooling/public-assets.mjs`):

1. **Compile-time globals (`frontend/svelte/src/app.d.ts`):**
   - `__MSO_BUILD_SHA__`: resolved in order from `MSO_BUILD_SHA`, `VERCEL_GIT_COMMIT_SHA`,
     `GITHUB_SHA`, `git rev-parse --short=12 HEAD`, or `"dev"`.
   - `__MSO_BUILD_MODE__`: `"demo"` when `MSO_DEMO_MODE=1`, otherwise Vite's `mode`
     (`"development"` or `"production"`).
2. **Build manifest (`frontend/svelte/build/build-meta.json`):** JSON record
   `{ sha, buildSha, buildId, mode, builtAt, assets }` listing the exact SHA, build ID,
   mode, ISO timestamp and the sorted non-Markdown asset inventory copied from `public/`.

## Workflows: offline mock demo vs Svelte + Rust/Node integration

Keep offline UI preview and live backend integration strictly separate.

### 1. Offline mock demo workflow (zero VPS, zero login, zero network)

Run one command from the repository root:

```bash
cd frontend/svelte && MSO_DEMO_MODE=1 bun run build && bun run preview
```

Or append `?demo=1` (or `?demo=true`) to any served Svelte UI URL. When demo mode is active:

- `frontend/svelte/src/lib/demo/demo-adapter.ts` (`isDemoMode`, `createDemoFetch`,
  `installDemoFetch`, `uninstallDemoFetch`) intercepts all `/api/*` requests purely in memory
  with zero calls reaching the network or host backend.
- Includes a mutable in-memory virtual filesystem rooted at `/home/demo` (`list`, `read`,
  `write`, `mkdir`, `delete`, `copy`, `move`, `search`, `usage`), session-only `/api/prefs`,
  synthetic auth (`demo-visitor`, role `owner`), synthetic monitor stats, processes and
  services, workflows, and fixtures for the registered app IDs.
- `frontend/svelte/src/lib/demo/DemoBanner.svelte` renders a high-contrast banner showing
  `Demo mode · Offline synthetic data · Build <sha>` plus an independent viewport preview
  size selector (`Desktop 1440px`, `Tablet 820px`, `Phone 390px`) separate from the OS shell
  selector.

### 2. Svelte + Rust/Node live integration workflow

Run the backend host (Node zero-Next server or Rust hybrid shell) and attach the Vite proxy
against loopback only (`frontend/svelte/tooling/backend-proxy.mjs`, carrying the route
allowlist and CSRF depth-2 checks):

```bash
# Terminal 1: start live MSO backend on 127.0.0.1:3000 (Node server or Rust hybrid runtime)
bun run start
# (or: MSO_RUNTIME=hybrid node scripts/hybrid-runtime.mjs)

# Terminal 2: run Svelte dev server proxying /api/* to the local backend
cd frontend/svelte && MSO_SVELTE_API_ORIGIN=http://127.0.0.1:3000 bun run dev
```

For production static serving without Vite, build once (`bun run svelte:build`) and run
`bun run start` (Node server) or `MSO_RUNTIME=hybrid node scripts/hybrid-runtime.mjs` (Rust
`mso-shell-host` serving `frontend/svelte/build` plus proxying and handling `/api/*`).

The dev proxy route table currently holds **91** exact routes and **4** route-family prefixes,
kept in lockstep with the Rust policy table by `scripts/check-proxy-parity.mjs`. It is a
development and preview mirror; it is not the production trust policy.

## Integration milestones

| Increment | Weight | Deliverable and acceptance | State | Progress |
|---|---|---|---|---|
| 1 | 10% | Independently built static Svelte entry; existing session and one-shot metrics; cancellation, malformed/auth/error/retry tests; light/dark narrow/desktop browser proof | Merged on `main` (PR #285, 2026-11-09); audited 2026-11-21 | **100%** |
| 2 | 15% | Real login, pending-device guidance, logout, 128-bit device ID, Owner device approvals/role/inline-revoke, CSRF depth-2, split-origin/MCP edge, plus first-login onboarding, `/api/auth/account` and `/api/auth/password` rotation | **Complete and verified locally (100%)** | **100%** |
| 3 | 25% | Window store, `<WindowFrame>` + `<svelte:boundary>`, History URL sync, layout persistence, `files` manager, `terminal` (PTY + live SSE), Service Center | **Complete and verified locally (100%)** | **100%** |
| 4 | 35% | 34 registered app IDs, 23 feature modules, 5 OS chromes, Files Search/Copy/Move UI, Workflows SVG topology, eleven-section Settings across five navigation modes, `LazyModals`, contract tests and Chromium journeys | **Structurally complete; module depth varies by ledger below** | **100%** |
| 5 | 15% | Full Next.js removal (2026-11-23), fail-safe runtime selector (`scripts/hybrid-runtime.mjs`), automated cutover and rollback drill (`scripts/cutover-drill.mjs`), same-host benchmark (`scripts/bench-hybrid-same-host.mjs`), iOS PWA standalone manifest and safe-area, `public/` asset SSOT, build SHA/mode identity, offline demo mode, and [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md); live `mso.service` switch and real-device iPhone proof pending | **In progress (70%); live prod cutover and real-device iPhone proof pending** | **70%** |

Increment 4 says "structurally complete" because registration, lazy loading and contracts
are complete for all 34 app IDs, while individual modules differ in depth. The ledger below
states that per module rather than asserting uniform completion.

## Feature status ledger (34 registered app IDs, 23 modules)

Status vocabulary: **Complete** means the described interaction is implemented and covered
by at least one test in `frontend/svelte/tests/`. **Read-only** means the surface renders host
state with deliberately no mutation control. **Partial** names the missing part.

| App ID | Module | State |
|---|---|---|
| `assistant` | `assistant` | **Complete:** `/api/models`, `POST /api/assistant` incremental SSE, IME-safe composer, Stop/Retry/New chat |
| `auth` | `auth` | **Complete:** session probe, password login, pending-device state, logout, 128-bit device ID, Owner device approval, role change and inline revoke, first-login onboarding, `/api/auth/account` and `/api/auth/password` rotation |
| `files` | `files` | **Complete:** `fs/list`, parent traversal, `fs/read`, `fs/write`, `fs/mkdir`, inline two-step delete confirm, Search/Copy/Move panel, five shell presentations (`finder`, `explorer`, `ios-files`, `android-files`, `dashboard`) |
| `editor` | `editor` | **Complete:** `fs/read` and `fs/write`, language and buffer stats, scroll-synced gutter, `Ctrl/Cmd+S`, Revert, dirty-close guard, draft in the exact-window store |
| `terminal` | `terminal` | **Complete:** `@xterm/xterm` (`^6.0.0`) + `@xterm/addon-fit` VT100 emulation (`term/open`, raw UTF-8 SSE `term/stream`, serialized `term/input`, resize, sticky Ctrl/Alt mobile keybar, theme sync) |
| `settings` | `settings` | **Partial (idle timer pending):** eleven sections (`appearance`, `quicklinks`, `models`, `mcp`, `memory`, `a2a`, `system`, `account`, `updates`, `audit`, `about`) including Browser Backup, Account Avatar, OpenAI OAuth, Project MCP, and Auto-lock preference (persists to `/api/prefs`; shell idle timer consumer in `WorkspaceRoot.svelte` pending); single in-Settings update signal; Owner-only audit |
| `shell-settings` | `shell` | **Complete:** `ShellSettingsApp.svelte` over `/api/prefs` for independent desktop and mobile shells, theme, wallpaper, font scale, reduce-glass, high-contrast and reduced-motion |
| `processes` | `monitor` | **Complete:** live CPU/RAM/Disk/Uptime via `/api/v1/sys/stats`, `/api/v1/sys/processes`, Rust `--native-metrics` compatible |
| `services` | `monitor` | **Read-only with Owner-gated actions:** `/api/v1/sys/services` inventory; lifecycle actions require `OS_SERVICE_CONTROL_UNITS` allowlisting, and the panel states that limit |
| `packages` | `managed-apps` | **Read-only:** local package cache view. The panel states that MSO does not refresh, install or upgrade packages from it |
| `apps` | `managed-apps` | **Complete:** `/api/v1/managed-apps` lifecycle, logs, backups + rollback/restore, remote/SSH probe, embedded proxy view, split-origin routing |
| `store` | `catalog` | **Complete:** `/api/v1/app-catalog` + `/api/v1/shell-apps` connect external app, manifest import, local/SSH discovery, domain binding, uninstall with inline confirm |
| `extensions` | `catalog` | **Complete:** Modular Features (`/api/v1/features`), Skills and Recipes (`/api/skills`), Skill Market (`/api/v1/skill-market`), and MCP Extension Installer (`/api/v1/project-mcp`) |
| `infra` | `infra` | **Complete:** Owner-only `/api/v1/infra/providers`, single canonical `convex` provider, zero secret rendering |
| `integrations` | `integrations` | **Complete:** Owner-only `/api/v1/integrations`, single canonical `convex` provider, one-time setup grant flow, zero secret rendering |
| `channels` | `integrations` | **Complete:** Owner-only `/api/v1/channels` inventory plus non-destructive connectivity Test |
| `memory` | `memory-graph` | **Complete:** Owner-only `/api/v1/memory-graph` counts, kind filter, search, neighbour edges, radial/web/layered layouts with pan, zoom and fit, Open-in-Editor handoff |
| `organization` | `organization` | **Complete:** `/api/v1/organization` units and seats hierarchy, search, runtime status badges, editor drawer and inspector |
| `workflows` | `workflows` | **Complete:** `/api/v1/workflows` list plus `?runs=1`, SVG topology with `computeFitViewport`, `clampZoom`, `bezierEdgePath`, node move and pan, inspector and library rail |
| `agent-vault` | `agent-vault` | **Complete:** Owner-only `/api/v1/agent-vault` loader, sync, snapshot summary, plain-text note viewer |
| `agent-group` | `agent-group` | **Complete:** Owner-only `/api/v1/agent-groups` cards, members, run prompt and active-run stop |
| `docs` | `docs` | **Complete:** structured `/api/changelog` parser with zero `{@html}`, filter and Quick Reference tab |
| `media` | `media` | **Complete:** `/api/v1/fs/raw` viewer for image, audio and video with text and unsupported fallback |
| `pickers` | `media` | **Complete:** 24-entry SVG icon catalog across 8 categories plus live `/api/v1/stock/search` image grid |
| `create-app` | `create-app` | **Complete:** Owner-only `/api/v1/shell-apps` registry, inline two-step remove, schema-v1 create form |
| `camoufox` | `runtime-apps` | **Complete:** `/api/v1/camoufox/service` start plus two-step stop, `/api/v1/camoufox/session` with masked credentials and safe viewer link |
| `bot-desktops` | `runtime-apps` | **Complete:** `/api/v1/desktop/containers`, screenshot preview, logs viewer, start plus inline two-step stop/restart |
| `n8n` | `runtime-apps` | **Complete with external dependency:** managed-app health, version and diagnostic bridge, safe dashboard link and install guidance. The embedded frame depends on the operator's n8n instance; a missing instance is a configuration fact, not a frontend bug |
| `t3` | `runtime-apps` | **Complete with external dependency:** reads the managed T3 app record, links to T3 Connect and can embed it. MSO does not sign in to or start a T3 server |
| `image-editor` | `creative` | **Complete:** `/api/v1/fs/raw` loader, multi-layer stack (image, drawing, text, shape), Select/Crop/Brush/Eraser/Text/Shape tools, tone sliders, filter presets, undo/redo with `Ctrl/Cmd+Z`, zoom Fit/50/100/200, PNG/JPEG/WebP export and `/api/v1/fs/write` save |
| `media-studio` | `creative` | **Complete:** multi-asset project workspace over `/api/v1/fs/raw`, reorder and remove clips, live preview and duration total |
| `reel-editor` | `creative` | **Complete:** vertical 9:16 preview frame, caption overlay, clip timeline add/reorder/remove, scrub slider and `MM:SS` timecode |
| `clipboard` | `shell` | **Complete:** `ClipboardPanel.svelte` over the shell clipboard store |
| `inspector` | `shell` | **Complete:** `InspectorPanel.svelte` renders the focused window's payload |
| `quicklinks` | `settings` | **Complete:** `/api/prefs` quicklinks list, safe `http(s)` validation, Owner-only add and inline two-step remove |

Two surfaces exist in the registry without a dedicated feature-module directory and are
served by the shell: `clipboard` and `inspector`. That is intentional; they share the exact
window store with the shell.

## Known gaps and unverified claims

1. **No end-to-end acceptance suite named `acceptance.e2e.ts`.** The Chromium coverage is
   three focused journeys (`creative-image-editor`, `creative-reel-editor`,
   `t3-workspace`) plus the shared `browser.mjs` harness. A prior revision of `docs/PRD.md`
   and `docs/implementation-plan.md` claimed a broader acceptance suite; it does not exist in
   this tree.
2. **`check-features.mjs` enforces full module governance.** All eight ratchets in
   `feature.boundaries.json` are actively computed (`slicesWithoutBarrel`,
   `slicesWithoutTests`, `frameSlicesWithoutAppFrame`, `rawConfirmCalls`,
   `rawLocalStorageSlices`, `minifiedProductionFiles`, contract completeness, and orphan
   checks).
3. **`--feature-sidebar-width` has no consumer.** Three further feature tokens are read only
   with inline fallbacks. This is not a working layout scale.
4. **Tier 2 / Tier 3 parity items remain open.** Assistant CRUD/approvals, n8n wizard/embeds,
   Reel Editor video render/keyframes, `/monitor` + Slice Resources, `/install` bootstrap page,
   and shell polish (Hot Corners, App Switcher, Notification Center, Widget Picker, Live
   Wallpapers, Auto-lock shell idle timer).
5. **Increment 5 and the live cutover are unfinished.** Switching `mso.service` from Node to
   the hybrid runtime on the production host, live-host RSS/CPU/latency proof and real-device
   iOS PWA standalone verification remain outstanding.
6. **Stage R1 has no real binary.** Tauri v2 needs OS WebKitGTK and GTK3 packages plus
   crates.io; the workspace `Cargo.lock` currently resolves only the two first-party crates.

## Measurement and final cutover gate

`scripts/hybrid-runtime.mjs` selects between Node (`scripts/server.mjs`) and Rust hybrid
(`mso-shell-host`) with automatic fail-safe fallback and zero state conversion.
`scripts/bench-hybrid-same-host.mjs` captures exact SHA, Node version, CPU/RAM, Rust startup
(2.75 ms), idle/active RSS (2.6/2.8 MiB), HTML plus CSP TTFB (0.455 ms p50) and native
`fs_jail` search (0.480 ms p50).

Do not switch `mso.service` in production without live-host rollback verification and
real-device proof for desktop, narrow mobile and iOS PWA standalone mode.
