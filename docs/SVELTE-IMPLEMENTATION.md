# Svelte implementation and cutover

**The MSO workspace is Svelte 5.** In the [audited source `f16b5dc`](https://github.com/rahmanef63/mso/tree/f16b5dc69109b95a82e83ab0b93ac1efac077008) on 2026-12-23, all 43 registered window IDs resolve to Svelte components. That is a count of window entry points, not a claim that every URL, external tool, backend route or physical device has completed migration. The [migration status](./MIGRATION-STATUS.md) owns the historical milestone scores and the current Svelte UI + Rust server target.

## How the workspace loads

| Question | Evidence at the audited commit |
|---|---|
| What does the browser load? | Both SvelteKit page templates, `/` and the catch-all, mount `WorkspaceRoot`. SSR is disabled. The [static adapter](../frontend/svelte/vite.config.js) builds `frontend/svelte/build` with an `index.html` fallback. See [route sources](../frontend/svelte/src/routes/) and [workspace](../frontend/svelte/src/lib/shell/WorkspaceRoot.svelte). |
| How many built-in windows use Svelte? | **43/43.** `APP_SLUGS` and `DOCK_APPS` in the [shell registry](../frontend/svelte/src/lib/shell/shell-registry.ts) match all 43 entries in [the lazy loader](../frontend/svelte/src/lib/shell/LazyWindowBody.svelte). They target **38 distinct `.svelte` files**: six Jellykit IDs intentionally use one component. Role filters affect what a particular user can launch. |
| How is the code organized? | [25 feature-module contracts](../frontend/svelte/src/lib/feature-contracts.ts): 20 frame, 2 iframe, 2 support, 1 shell. These group related code and are not 25 routes. The [feature catalog](./SLICE-CATALOG.md) describes them. |
| What source files were counted? | Under `frontend/svelte/src`, Git tracks **299 `.svelte`**, **318 `.ts`** and **61 `.css`** files. TypeScript and CSS support the Svelte UI; their presence is not a remaining React percentage. No `.tsx` or `.jsx` files under `frontend`, `app`, `lib` or `scripts`; neither frontend nor root manifest or resolved Bun packages require React, React DOM or Next.js. |
| What serves it? | By default [Bun](../scripts/server.mjs) runs the [Web Fetch router](../lib/http/router.ts), which tries matching route handlers before the [static asset/SPA fallback](../lib/http/static-assets.ts). The [optional Rust cockpit](./RUST-SHELL-PLAN.md#run-the-rust-host) can serve the same frontend build in front of the Bun API. The presence of a Svelte component is not evidence of a Rust API implementation or a deployed host version. |

### Which browser surfaces are not whole Svelte pages?

- In-app Integrations loads [`IntegrationsView.svelte`](../frontend/svelte/src/lib/integrations/IntegrationsView.svelte). A **direct request** to [`/integrations`](../app/integrations/route.ts), [`/integrations/embed`](../app/integrations/embed/route.ts) or [`/integrations/manager`](../app/integrations/manager/route.ts) hits a standalone [HTML document](../lib/infra/setup-page.ts) before the SPA fallback. Its provider navigation can mount the [shared Svelte module](../frontend/svelte/src/lib/integrations/manager-provider-navigation.ts); a DOM fallback remains.
- [OAuth consent](../app/oauth/authorize/route.ts) returns server-generated HTML. [MCP app resources](../lib/mcp/ui-resources.ts) are HTML for MCP clients. Neither is another dock window or evidence that Next.js is still running.
- The [n8n](../frontend/svelte/src/lib/runtime-apps/N8nApp.svelte), [T3](../frontend/svelte/src/lib/runtime-apps/T3Workspace.svelte) and [Camoufox](../frontend/svelte/src/lib/runtime-apps/CamoufoxViewer.svelte) windows can embed separate dashboards or a remote viewer. MSO builds the surrounding UI, not those external products. [Jellykit](../frontend/svelte/src/lib/jellykit/JellykitCategoryApp.svelte) is a Svelte directory that **links out** to the tools.

## Feature ledger: 43 registered window IDs

Each ID below has a Svelte entry. The third column describes what a user sees, not a claim that every operation, provider or device has passed a live test.

| Area | Registered IDs | What the window provides |
|---|---|---|
| Agents | `assistant`, `agent-group`, `agent-vault`, `memory`, `organization` | Alfa chat and recorded sessions, group discussions, vault notes, memory graph and organization tree. Their records, permissions and execution capabilities come from the backend. |
| Files | `files`, `editor`, `explorer` | Filesystem browser, code/text editor and resource explorer for session artifacts. |
| Host and devices | `terminal`, `devices`, `processes`, `services` | PTY terminal, device management, metrics, process and service inventory. Service controls depend on host policy. |
| Software | `apps`, `packages`, `store`, `extensions`, `create-app` | Managed app lifecycle, local package-cache viewer, catalog, extensions and manifest editor. Opening a window does not install a package. |
| Automation | `workflows`, `task-scheduler`, `task-manager` | Workflow graph editor, schedules and task status. The UI does not replace the host runner. |
| Connections | `integrations`, `channels`, `infra` | Integration directory and provider setup, channel bindings, infrastructure inventory. Provider availability depends on host configuration. |
| Shell and settings | `docs`, `settings`, `shell-settings`, `clipboard`, `inspector` | Documentation, account/host settings, shell appearance, workspace clipboard and focused-window details. |
| Media and editing | `media`, `pickers`, `image-editor`, `media-studio`, `reel-editor` | Previews, pickers, image layers and editing controls, media projects and the reel timeline. |
| Runtimes | `camoufox`, `bot-desktops`, `n8n`, `t3` | MSO controls and diagnostics; remote sessions and embedded third-party views remain separate. |
| Jellykit directory | `jellykit`, `jellykit-pdf`, `jellykit-images`, `jellykit-video`, `jellykit-audio`, `jellykit-developer` | Hub and category views share one component. Opening a listed tool leaves the MSO directory. |

Authentication is [support code](../frontend/svelte/src/lib/auth/); Quicklinks is a [Settings section](../frontend/svelte/src/lib/settings/settings-sections.ts). Neither is an additional registered app ID. The macOS, Windows, Dashboard, iOS and Android layouts present the same workspace.

## Run the UI: demo, API development or Rust cockpit

**Mock demo.** After installing dependencies as in the [README](../README.md#try-the-demo-locally), start the local Vite server:

```sh
cd frontend/svelte
MSO_DEMO_MODE=1 bun run dev
# Open http://127.0.0.1:5173/
```

The [demo adapter](../frontend/svelte/src/lib/demo/demo-adapter.ts) and [fixtures](../frontend/svelte/src/lib/demo/demo-responses.ts) handle `/api/*` requests in memory; file actions operate on a virtual filesystem. The browser still fetches the UI and its assets. No live MSO API or credentials are needed. To preview the built demo instead, run `MSO_DEMO_MODE=1 bun run build && bun run preview` in that directory.

**Development with a real API.** Run these in separate terminals from the repository root. This mode talks to your host; do not use it in place of a mock for testing destructive actions.

```sh
# 1. Bun API (with an appropriately configured local development installation).
bun run start --hostname 127.0.0.1 --port 3000

# 2. Vite on http://127.0.0.1:5173/ with its loopback-only API proxy.
cd frontend/svelte
MSO_SVELTE_API_ORIGIN=http://127.0.0.1:3000 bun run dev
```

The [Vite proxy](../frontend/svelte/tooling/backend-proxy.mjs) is for development/preview, not the production authorization policy. `node scripts/check-proxy-parity.mjs` compares its route list to the Rust proxy policy and checks intentional differences.

**Static build and Rust cockpit.** `bun run svelte:build` packages the UI; Bun can serve it directly. For the optional Rust cockpit, follow [Run the Rust host](./RUST-SHELL-PLAN.md#run-the-rust-host): keep Bun on loopback port 4005 and start Rust on 4174. The cockpit adds [Alfa peer listing and actions](./progress/2026-12-23-alfa-control-room.md) (`GET/POST /api/v1/alfa/peers`), which standalone Bun does not expose. The [runtime selector](../scripts/hybrid-runtime.mjs) reports a selection or fallback; selecting a plan alone does not launch a process.

### Asset packaging and build identity

- Edit the root `public/` assets, not the generated copy. The [asset tooling](../frontend/svelte/tooling/public-assets.mjs) lists the packaged directories (wallpapers, app icons, branding and demo media) and SVG/PNG/PWA icons in `PUBLIC_ASSET_ENTRIES`. Vite dev serves assets from `public/` and leaves reserved backend paths alone. On build, the [static adapter](../frontend/svelte/vite.config.js) copies the listed assets without Markdown into `frontend/svelte/build/`. The preview server sends missing non-document asset requests to a 404 rather than returning HTML; app page loads can use the SPA fallback.
- The UI reads [`__MSO_BUILD_SHA__` and `__MSO_BUILD_MODE__`](../frontend/svelte/src/app.d.ts). The SHA comes from a valid `MSO_BUILD_SHA`, `VERCEL_GIT_COMMIT_SHA` or `GITHUB_SHA`, then the Git checkout. When Git is unavailable the archive fallback uses a valid `NEXT_PUBLIC_COMMIT_SHA`, otherwise `dev`. `MSO_DEMO_MODE=1` stamps `demo`; otherwise the build uses Vite’s mode.
- After building, inspect `frontend/svelte/build/build-meta.json`: it contains `sha`, `buildSha`, `buildId`, `mode`, `builtAt` and the sorted `assets` list. On a normal checkout with no override, compare `sha` to `git rev-parse --short=12 HEAD`. Checking this file locally identifies a **build**, not a running installation.

## Verification and remaining cutover work

At the audited commit `frontend/svelte/tests/` contains **192 `*.test.ts` files** and **45 `*.browser.mjs` files** directly in that directory. These are file counts, not successful test runs. The [frontend package scripts](../frontend/svelte/package.json) distinguish the unit suite, selected browser journeys and the shell matrix. For a focused check of shell profiles, lazy modals, Jellykit links and workspace media handoff:

```sh
cd frontend/svelte
node --test tests/shell-design.test.ts tests/shell-lazy-modals.test.ts \
  tests/jellykit-catalog.test.ts tests/workspace-root-media-wiring.test.ts
```

**Still open:** the [physical iPhone checklist](./CUTOVER-RUNBOOK.md#43-ios-safari-standalone-pwa) needs standalone navigation from the Home Screen, safe areas in portrait and landscape, authenticated session persistence after force-quit/relaunch, and terminal/assistant stream recovery after suspension. Responsive browser tests, repository counts and a successful build do not close these four checks or prove what any host currently serves.

## Historical checkpoint: 2026-11-29

The November ledger recorded this weighted milestone (quoted verbatim, **not** the current migration score):

- **Svelte Static Frontend Track:** **~96.0%** (**Inc. 1-4 = 100%**, Next.js removed 2026-11-23, **Inc. 5 = 70%** with asset SSOT, build identity, Settings/Files restoration across five shells, and offline demo mode).

The [December 13 hybrid milestone](./MIGRATION-STATUS.md#historical-milestone-score-2026-12-13) uses later acceptance evidence. Neither score estimates how much of the subsequent Bun-to-Rust server target is complete. The [original implementation rows and open gaps](https://github.com/rahmanef63/mso/blob/f16b5dc69109b95a82e83ab0b93ac1efac077008/docs/SVELTE-IMPLEMENTATION.md#L125-L198) preserve the historical per-feature notes; the [original asset/build instructions](https://github.com/rahmanef63/mso/blob/f16b5dc69109b95a82e83ab0b93ac1efac077008/docs/SVELTE-IMPLEMENTATION.md#L31-L62) are available for that snapshot.
