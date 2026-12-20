# mso (product name: **MSO**)

Mobile-first web cockpit for a headless VPS, from any browser. Desktop-style UI
metaphor over a vertical-slice stack; value is utility (terminal/files/monitor/
browser), not an OS. Repo/service/domain keep the `mso` slug; "MSO" is the
UI brand. **Self-contained**: one Svelte 5 static frontend plus a zero-framework
fetcher runtime, no database, no external agent. It runs AS a host process and controls
its own machine.

- Stack: **Svelte 5 + SvelteKit static adapter** (`frontend/svelte/`) · TypeScript ·
  hand-authored CSS tokens in `frontend/svelte/src/styles.css`. No React, no Next.js,
  no Tailwind, no component kit on `main`.
- Runtime: **Bun/Node Web Fetch router** — `scripts/server.mjs` (HTTP server, body limits,
  WebSocket upgrades) + `lib/http/router.ts` (dispatches `app/**/route.ts`, applies
  `proxy.ts`, serves `frontend/svelte/build/`). Optional native shell host: `rust-shell/`.
- Auth: password + device approval → HMAC signed-cookie session plus live
  Viewer/Operator/Owner role (`lib/auth/`). No Convex, no Clerk; roles are device-scoped
  over one Unix service account, not named-user SSO.
- Host access: `lib/host/` does fs/exec/sys directly (Node `fs` + `child_process`),
  bounded by `OS_FS_READ_ROOTS` / `OS_FS_WRITE_ROOTS`.
- Layout: `app/**/route.ts` + `frontend/svelte/src/lib/<module>/`; modules register in
  `frontend/svelte/src/lib/feature-contracts.ts` and the shell registry.

## Read first
- `docs/PROGRESS.md` — source of truth for historical **WHY**, newest entry first.
  Current code and the current-reference documents classified by `docs/README.md` define what
  exists now; dated audits/plans may intentionally preserve obsolete details.
- `README.md` — what it is, features, security model, quickstart.
- `.env.example` — every var you can actually set. Reconciled against `process.env`
  in code on 2026-08-03 (Camoufox, memory/threads paths, `NEXT_PUBLIC_COMMIT_SHA`,
  `NEXT_PUBLIC_BUILD_ID`). What is still deliberately absent is what you never set by hand:
  systemd's (`NOTIFY_SOCKET`, `WATCHDOG_USEC`), the OS's (`PATH`, `SHELL`), test-only ones
  (`E2E_BASE_URL`, `OPENCLAW_HOME`), and `OS_BROWSER_*`, which belong to the retired
  `os-browser/` sidecar and not to this app. Still grep `process.env` before adding a new one.
- **The code wins over any doc.** `docs/README.md` classifies the doc set. Current
  reference docs (including `docs/ARCHITECTURE.md`) must track `main`; dated audits/plans
  are explicitly historical and may preserve obsolete implementation details only inside
  that historical context.
- [`docs/FRONTEND-CONTRACT.md`](./docs/FRONTEND-CONTRACT.md) — required for every frontend,
  state and responsive change, including native DOM surfaces; shell → feature → UI-kit ownership,
  action semantics, accessibility, state lifetimes and per-feature evidence.
- `frontend/svelte/src/lib/assistant/` — the current Alfa assistant surface; the durable
  Agent / Tool / Skill / Playbook contract lives in `docs/ARCHITECTURE.md` and
  `docs/MCP-FEATURE-IMPLEMENTATION.md`.
- `docs/MCP-FEATURE-IMPLEMENTATION.md` — stepwise observe/map/bound/reverse-engineer/
  verify playbook for MCP tools, trusted skills and project capabilities.

**The doc set, and the one rule.** `docs/README.md` is the map. `docs/PROGRESS.md` is
the historical archive for WHY; **for new feature PRs, write a standalone file under
`docs/progress/YYYY-MM-DD-<slug>.md`** so parallel PRs never conflict on line 1 of
`docs/PROGRESS.md` (see [`docs/progress/README.md`](./docs/progress/README.md)). Current
reference docs describe today's contracts; dated plans/audits are historical. Do not start a
second hand-written changelog (`docs/CHANGELOG.md` is **generated from git subjects** by
`scripts/gen-changelog.mjs`, deferred for a local non-`main` run only when untouched relative to
`origin/main`, always checked inside CI, and regenerated on `main` by `bun run ship` so Settings →
Account → About renders an accurate "What's new" without cross-PR merge conflicts).


**Comparison is generated policy, not hand-written marketing.** Edit only
`docs/comparison-data.json`, then run `node scripts/gen-comparison.mjs`. The generator owns the
short README reference and full `docs/COMPARISON.md`, requires an existing repo evidence path for each MSO cell,
restricts competitor sources to reviewed official hosts, requires the SEO-readable words `Strong`,
`Partial`, and `Not offered` rather than icon-only status legends, and expires review after 90 days.
Do not raise a rating because a feature is planned; implementation evidence must land first.

**Service Center never becomes a shell-shaped button collection.** Inventory is Viewer, bounded
journal is Operator, and lifecycle is Operator plus an exact `OS_SERVICE_CONTROL_UNITS` match. Unit
names/actions are fixed argv and wildcards are rejected. Package visibility is cache-only and has no
apply action. New network/storage/user/firewall modules need their own typed policy and tests.

**New workflow skills use `bun run skill:new`, then `bun run skill:check`.** The source template is `templates/mso-skill-flow/SKILL.md.template`; do not hand-copy an untrusted skill into the official root.

**Systematic implementation is the default.** Resolve the canonical source and running target;
reproduce before editing; map the end-to-end pattern and every relevant limit; compare a working
analogue; run one discriminating experiment at a time; make the smallest reversible change; then
verify targeted contract, build, runtime and browser/client state. Do not repeatedly retry the same
failed operation, edit temporary/generated copies, or claim completion from a zero exit code. For
MCP features use `docs/MCP-FEATURE-IMPLEMENTATION.md` and the
`mso-mcp-feature-engineering` skill; tool name/schema/scope/audit/parity/toolset/client refresh and
skill trust/routing are one release contract.

**Shipping is `bun run ship "<conventional commit>"`, not `git push`.** Prod is
systemd with NO webhook, so a pushed commit changes nothing the owner can see until
someone rebuilds. The script does changelog → commit+push (gates run) → build →
restart → and then verifies the served CSS chunk actually resolves. When invoked
through MSO/MCP, it automatically hands build/restart/verification to the owner
`mso-self-update.service` transient user unit after the gated push: replacing
`mso.service` kills every process in its cgroup, including `nohup` children and the
MCP call itself. Poll `systemctl --user is-active mso-self-update.service` and
`~/.mso/self-update.log`; do not treat the handoff call returning as deployment
completion. An SSH invocation remains synchronous. Order is load-bearing: the
changelog is derived, so regenerating it AFTER the commit leaves it one commit behind
forever; and build-then-restart, never the reverse.
Deleted 2026-07-28 as dead: `SHELL-INTEGRATION-PLAN.md` and `SYNC-PLAN.md` (both target
sibling repos that do not exist on this machine), `browser-agent-plan.md` (the retired
Playwright sidecar), `SIXFIX-PLAN.md` (a finished dated fix list). Nothing linked to any
of them. Deleted 2026-07-30 in the same spirit: `PLAN.md` (the "master plan" — every
section contradicted by shipped code, and its one unique asset, a legacy-dashboard-vs-MSO
table, is descriptive rather than decision-carrying) and `MULTISHELL-PLAN.md` (its sibling
repo is gone, all six phases are checked off, and PROGRESS.md:574 reverses its one unique
decision). Both recoverable with `git show bccd0b1:docs/<name>`. Deleted 2026-08-10
(`git show 421ab7f:docs/<name>`): `IOS-PARITY-REFACTOR-PLAN.md` (every phase ✅, and the
`mock-os/` tree it refactored toward no longer exists), `DESIGN-RECONCILE.md` (self-labelled
ARCHIVE, same missing tree), `MOBILE-RESPONSIVE-PLAN.md` (phases 1–4 shipped; phase 5 is the
Playwright verification chore already described below), `SHELL-LAYOUT-KIT.md` (documented
`AppHeader`/`AppInspector`, both deleted the same day), and `AUDIT-2026-06-14.md` +
`SCORECARD-2026-06-14.md` (every row shipped or gone stale — one cites an `/api/v1/browser`
route that does not exist and a coverage install that already happened). **`AUDIT-2026-06-11.md`
STAYS** — five source comments cite its findings by number. `SHELL-FIDELITY-PLAN.md` and
`DRAWER-MENU-BYOK-PLAN.md` also stay: both look finished and are not, each carrying an
unstarted tail (phases D–F, and providers D2–D4). PROGRESS.md's pre-2026-06-15 tail (34
entries) was trimmed the same day; it is one `git show` away.

## Architecture
```
browser ──https──> mso (scripts/server.mjs :4005) ── lib/http/router.ts
                    │   ├─ app/**/route.ts  (host API, MCP, OAuth, A2A)
                    │   ├─ proxy.ts         (CSP nonce, origin gate, app-host rewrite)
                    │   └─ frontend/svelte/build/  (static Svelte 5 UI)
                    └─ lib/host → Node fs/child_process (host)
              signed-cookie auth (lib/auth)
```
`lib/http/router.ts` is a file-system Web Fetch router: it resolves every
`app/**/route.ts` module, dispatches the request, then applies `proxy.ts`. `proxy.ts` still
owns the managed-app host rewrite, the mutating-`/api` same-origin gate and the per-request
CSP nonce, but it is a plain Web Fetch middleware now, not Next middleware. There is no
`middleware.ts`, no `.next` output and no App Router runtime.

The Browser app is **Camoufox** — a real anti-fingerprinting Firefox on a headless
X display on this host, streamed over noVNC from the reserved split-origin host
`camoufox.<managed-app-domain>`. `proxy.ts` requires a live Operator/Owner device role,
strips cockpit credentials before loopback noVNC, and permanently 404s the retired
same-origin `/camoufox-vnc/*` path. It replaced BOTH the old Playwright sidecar
(`os-browser`, :4002, retired) and the sandboxed-iframe browser that briefly followed it—an
iframe cannot render most of the web because X-Frame-Options refuses framing on many sites.
`os-browser/` stays in-repo only as the Playwright install used by `scripts/e2e` and
`scripts/capture-cli.mjs`.
- `/api/v1/*` = the host API (fs/exec/sys/term/apps/camoufox/managed-apps), every
  route resolves the live device role first. Only explicitly listed reads are Viewer; every unclassified route
  fails up to Owner. Operator exceptions must be explicit and bounded. There is no `/api/v1/browser`.
  Client picks mock (default) vs live in Settings → Server.
- `/api/auth/*` = login/logout/me/devices. `/api/config` = BYOK AI key.
- Persistence is local: window layout + app registry in browser storage via the shell
  preference stores; device allowlist + config in `~/.mso/*.json`.

## Shell framework (generic shell + brand registry)
The shell is NOT one feature module. It is split so the whole desktop + mobile shell can
follow one manifest-driven registry:
- `frontend/svelte/src/lib/shell/` — the **generic, brand-free** framework: window store
  (`window-store.ts`: `createWindowStore`, `computeSnapRect`, `serializeLayout`,
  `hydrateLayout`, `stateToUrl`, `urlToApp`), `shell-registry.ts` (`DOCK_APPS`, command
  entries), `shell-design.ts` (`ShellFamily` = apple/fluent/material/dashboard and the five
  shell ids `macos`, `windows`, `dashboard`, `ios`, `android`), `shell-prefs-store.ts`,
  `wallpaper-store.ts`, `notifications-store.ts`, `context-menu-store.ts`,
  `window-feature-state.ts` (exact-window ephemeral state), and the chrome components
  (`MacosDock`, `MacosMenuBar`, `WindowsTaskbar`, `WindowsStartMenu`, `IosHomeScreen`,
  `AndroidShell`, `DashboardShell`, `MissionControl`, `LaunchpadModal`, `CommandPalette`,
  `LockScreen`, `NotificationToast`, `WidgetsBar`, `WindowFrame`, `WorkspaceRoot`).
- `LazyWindowBody.svelte` + `lazy-modals-meta.ts` load app bundles on demand; dock hover
  warms the chunk so first open stays instant.
- `shell-bridge.ts` is the transport seam between the web/PWA surface, the loopback
  Rust-host surface and the Tauri desktop shell (`detectShellBridge`, `resolveApiUrl`,
  `parseHostOrigin`). Keep the default same-origin relative `/api/*` behaviour.
- **Windowing** (`shell/window-store.ts`): default is single instance per app (reuse/focus);
  `multi` spawns a fresh window each open. Window coords are section-relative, so snap and
  maximize geometry must use the work-area helper, the drag snap preview must be
  `position:absolute`, and drag commits must use `offsetLeft/offsetTop`, never viewport
  `getBoundingClientRect`.
- **Dock = macOS behaviour**: clicking a running app focuses its front window; hovering
  shows its open windows to switch plus a "New Window" entry for `multi` apps. Opening
  surfaces (Launchpad/Spotlight) spawn.
- Add an app = `shell-registry.ts` entry + `feature-contracts.ts` entry + module directory.
  Add a shell feature = a new module under `shell/` and a registry entry. No per-app chrome
  forks; keep `docs/SLICE-CATALOG.md` counts in sync (machine-checked).

## Routing — the OS is addressable (keep windowing!)
- ONE catch-all route, `frontend/svelte/src/routes/[...slug]/+page.svelte`, with
  `frontend/svelte/src/routes/+layout.ts` setting `ssr = false`. There are no per-app pages.
  Windowing is untouched; only the **focused** app + its launch path is mirrored to the URL
  (`/files/home/user`, `/code`), owned by `shell/window-store.ts` (`stateToUrl`/`urlToApp`).
- **URL writes use the History API, NOT SvelteKit `goto`.**
  Opening a window is pure client state; `goto` triggers a full router transition and
  remount (slow, flashy, and it breaks the sync). Use `window.history.pushState` /
  `replaceState` plus `popstate`.
- App URL slugs are assigned centrally in `shell-registry.ts`; app modules stay URL-agnostic.
  Dock and Launchpad anchors render `href` only so middle/⌘-click and copy-link work;
  left-click is intercepted and never navigates.
- The static server must answer missing extensioned assets with a real `404 text/plain`
  (`frontend/svelte/tooling/public-assets.mjs`), not the app HTML with 200. HTML-with-200
  for a missing `.js`/`.webp` becomes a wrong-MIME refusal with no recovery path.
- Raw `<img>` is correct for host-fs images and the live Camoufox stream (dynamic/auth'd
  bytes). Do not introduce an image optimizer dependency for them.

## Deploy / ops (instance-derived, not source-hardcoded)
- `mso.service` normally serves the current installed checkout on :4005. Resolve its actual
  `WorkingDirectory` from the service unit and its browser origin from `OS_PUBLIC_ORIGIN`; never
  copy a maintainer home path, hostname, or sibling app domain into portable source.
- Optional demo/review runtimes are installation-owned and must remain mock-only, loopback-bound
  unless explicitly published, and outside the canonical checkout. Discover their actual service
  unit/worktree instead of assuming a user or path.
- **Deploy prod:** use `bun run ship "<conventional commit>"`. It regenerates the derived
  changelog, runs committed pre-push gates, builds the Svelte bundle out of tree, pushes the
  exact SHA, then finalizes the supported service replacement and chunk verification. Through
  MSO/MCP, finalization runs in `mso-self-update.service`; completion is proven only when the
  log ends `UPDATE OK`. Operator update/recovery is Settings → Update MSO or
  `mso update [--rebuild]`. Do not use a bare in-place build merely to verify code.
- **Service worker** is served from `app/api/sw/route.ts`. It caches only icons + manifest,
  never chunks or HTML, and bakes the build id into its cache name so browser clients detect
  a new deployment.
- **Build output is `frontend/svelte/build/`**, promoted atomically by
  `scripts/lib/promote-next-build.sh` (`promote_staged_svelte_build`, called from
  `scripts/self-update.sh`). `build-meta.json` carries the build sha/id the server reads at
  boot when the env vars are unset.
- **New routes need a clean build.** On a live production checkout use `mso deploy`; for
  verification use `mso build`. Never replace a live bundle underneath a running server.
- **`bun run build` is fail-closed on a live checkout** (`scripts/build-safe.sh`: it refuses
  when a live runtime owns the checkout). Use `mso build` for the out-of-tree compile proof and
  `mso deploy` for a production rebuild. Raw `bun run svelte:build` is an internal deploy
  primitive only after the supported lifecycle has quiesced the runtime.
- **The Browser app powers a systemd USER unit** whose `ExecStart` points at
  `scripts/camoufox-vnc-service` in this repo. The script discovers the current user-local
  Camoufox executable unless `CAMOUFOX_BROWSER` explicitly overrides it.
- For browser verification, discover an available authenticated/local or mock-only endpoint from
  the current installation; do not encode an operator hostname or home path into tests.

## Pull request readiness

Follow the cross-agent hard gate in [`AGENTS.md`](./AGENTS.md#pull-request-readiness-mandatory-for-all-coding-agents).
Use `bun run pr:local` before pushing a committed task branch and
`bun run pr:security` for pinned CI scanner parity where Docker is available.
If either is missing/failed, keep the PR in **Draft** and explicitly record the
blocker. CodeQL and review-thread clearance are GitHub-side gates after PR
creation; a local green run cannot supersede them. Never bypass branch rules.

## Rules in force
- **One canonical checkout; parallel work only through isolated hidden worktrees.**
  The canonical `main` checkout is a **release/integration surface, not an agent scratchpad**. Automated source-changing work must happen in a task-owned hidden worktree; if canonical is dirty with another session's work, stop and preserve it rather than stashing, resetting, committing, merging or overwriting on that session's behalf. Only a release/integration step may advance canonical after the candidate and concurrent work are independently preserved and verified.
  the current `git rev-parse --show-toplevel` checkout on `main` is the canonical release SSOT.
  Never create task-specific `mso-*` siblings under `~/projects` and never let two
  sessions share one worktree, `HEAD`, or index. If parallel work is necessary, use one
  Git worktree per task under `~/.cache/mso-worktrees/mso-<task>`. Never put a development
  checkout under `~/.mso`: host-file security deliberately treats that entire tree as private state. The older one-checkout rule
  existed because shared-index sessions repeatedly wiped/bundled each other's work;
  isolated worktrees solve that collision without creating another source of truth.
  A worktree is development-only: preserve its tracked/untracked WIP, reconcile every
  user-deliverable commit into `main`, verify there, and ship through `bun run ship`.
  Do not call a feature shipped while it exists only in a worktree/feature branch; the
  installer and updater intentionally deliver only `origin/main`. Never prune a dirty
  worktree until its intended work is committed/archived and accounted for.
- Max 200 lines/file, single responsibility, shared design tokens not hex, mobile-first.
  Modules under `frontend/svelte/src/lib/` own their own surface; cross-module imports go
  through the module's own API files, never through another module's internals.
- `/api/v1` host ops go through `lib/host` (bounds + realpath checks) — never call
  `fs`/`child_process` straight from a route.
- Autonomous coding agents must use isolated task branches and PR review, never push
  directly to `main`. Human-owned release integration still uses the verified
  `bun run ship` path after review. Conventional commits + Claude co-author.
- **The gates live in `scripts/gates.sh`, which IS committed.** `.git/hooks/pre-push`
  is a one-line shim that execs it; reinstall with `bash scripts/gates.sh --install`.
  On non-`main` feature branches, `scripts/gates.sh` runs change-aware `scripts/run-smart-gate.mjs --pr-fast`
  (typecheck, changed-file lint, all static checks including `scripts/check-features.mjs`, and
  affected Vitest targets) so iterative PR pushes finish in ~20-45s instead of ~12 min.
  On `main` (`bun run ship`), in CI, or with `MSO_GATE_FULL=1` (`bun run pr:local`), it runs the
  complete release gate: `bun run verify` (with path-gated `scripts/run-svelte-if-changed.mjs`
  running `svelte:install`/`svelte:check`/`svelte:build`/`svelte:e2e` locally),
  `gen-changelog.mjs --check`, strict high/critical audit, and `scripts/verify-build.sh`
  (out-of-tree, `--reflink=auto`, optional `MSO_E2E_JOBS` parallelism, and atomic bundle
  promotion in `scripts/self-update.sh` via `scripts/lib/promote-build.sh`). Hook
  installation resolves Git's hook path, including linked worktrees. Build verification stays
  out-of-tree; never bypass gates.
- **Modular feature packages (`~/.mso/features/`):** standalone features that should ship/update
  without rebuilding the Svelte core bundle or restarting `mso.service` are packaged via
  `bun run feature:pack` and served through `/api/v1/features` with `O_NOFOLLOW` fd reads, live
  `minRole` checks, full-package SHA-256 file integrity, and opaque-origin sandboxed framing
  (`sandbox allow-scripts` CSP + `sandbox="allow-scripts"` iframe). See
  [`docs/MODULAR-FEATURES.md`](./docs/MODULAR-FEATURES.md).
- **`bun run audit` ≠ `bun audit`.** The script is `scripts/audit.mjs`, which wraps
  `bun audit --json` because raw `bun audit` fails CLOSED — offline it exits 1, the
  same code as a real advisory, which would turn every network blip into a fake
  security failure. It skips when the registry is unreachable, applies a high/critical
  floor, and keeps an `IGNORE` map (keyed by GHSA, with a reason and a date) for
  advisories with no upstream fix. `--json` ignores `--audit-level`/`--ignore`, so the
  filtering is done in the script. `bun run audit:strict` fails closed on unavailable,
  malformed or incomplete evidence and is mandatory inside `security:ultimate`. CI also
  runs the raw fail-closed command: an incomplete audit is never a security pass.
- **`bun run test:features` runs test areas separately.** PASS requires executed tests;
  PARTIAL/SKIPPED evidence exits 2 and is listed explicitly. This is unit/integration
  coverage, not proof that every UI workflow or third-party integration works.

## MCP server (`/mcp`) — optional, OFF by default
An MCP endpoint so ChatGPT / Claude.ai / Cursor can drive the host. `lib/mcp/*`
includes OAuth/PKCE/store/scope, read/discovery/learning/power/write tool catalogs,
toolset metadata, workflow activity and dispatch; routes live under `/mcp`, `/oauth/*`
and `/.well-known/oauth-*`. **`OS_MCP_ENABLED=1` or every one of those routes 404s** —
that is the kill switch, and demo mode forces it off. Read `docs/MCP.md`; for ChatGPT
setup/diagrams use `docs/CHATGPT-PLUGIN.md`.
Implementation changes must also follow `docs/MCP-FEATURE-IMPLEMENTATION.md`; inspect
the real runtime and working analogue before changing a tool or skill contract.
- **`/mcp` is deliberately NOT under `/api`.** `proxy.ts` blocks mutating `/api` that
  cannot prove same-origin and an MCP client is cross-origin by definition; the bearer
  is the control, not the CSRF gate. `proxy.ts` exempts `/mcp`, `/oauth/token`,
  `/oauth/register` and `/.well-known/oauth-*` from BOTH that gate and the document
  CSP. `/oauth/authorize` is NOT exempt — it is a real HTML page and needs its nonce.
- **Tool execution is transport-neutral.** `lib/capabilities/*` owns scope, required-argument validation, workflow correlation, rate limits, audit/activity and execution semantics. MCP/A2A/agent surfaces are adapters over that kernel. Host operations flow through narrow `lib/host/*-api.ts` facades, which preserve `OS_FS_*_ROOTS`, the credential denylist (including `~/.mso`) and destructive-command guards. Do not reimplement a guarded host operation inside an adapter.
- Scope ladder `read < write < exec`, picked per token on the consent page, capped by
  `OS_MCP_MAX_SCOPE`. Fresh installs write `OS_MCP_ENABLED=0` and `OS_MCP_MAX_SCOPE=read`
  (explicitly set `OS_MCP_ENABLED=1` and raise `OS_MCP_MAX_SCOPE` to `write` or `exec` only
  when required; if `OS_MCP_MAX_SCOPE` is omitted, empty or not a known scope, the runtime
  ceiling fails closed to `read`, and unattended workflow webhooks inherit that ceiling). The
  Rust port of this rule is `rust-shell/crates/mso-shell-core/src/mcp_policy.rs`; both runtimes
  test against `security/mcp-scope-ceiling.tsv`, so change them together. The OAuth issuer on
  `/oauth/authorize` uses `publicOrigin(req)` like `/oauth/token` and discovery: `OS_PUBLIC_ORIGIN`,
  otherwise the request Host, never `X-Forwarded-Host`. On `/oauth/authorize`, consent always preselects `read` regardless of
  the configured ceiling. `tools/list` filters by granted scope AND `tools/call` re-checks it —
  a client can call a name it was never shown.
- **Tool names are an MSO public API contract.** Keep global names MSO-owned and generic.
  Project-owned MCP names are data behind `project_mcp_tools` / `project_mcp_call`; never copy them into the global catalog.
  The exact full MSO catalog **and** compact ChatGPT profile are source-generated in [`docs/generated/MCP-CATALOG.md`](./docs/generated/MCP-CATALOG.md); `GET /mcp` remains the live version/hash authority. Hidden ChatGPT-profile names are rejected at call time, not merely omitted from `tools/list`.
- Store is `~/.mso/mcp.json`, **sha256 only**, same atomic-write + fail-loud-on-corrupt
  rule as `lib/auth/device-store.ts`. Codes are single-use, 60 s, deleted BEFORE the
  token is minted. `browser_status` must never return the VNC password — that profile
  holds a live Google session.
- **The capability kernel writes the audit trail, because model-facing tools bypass route-layer audit.** `/api/v1` routes audit at the route layer; capability tools may call guarded host APIs directly, so `lib/capabilities/execute.ts` enforces scope/rate/workflow telemetry and records declared `CapabilityTool.audit` actions once for MCP/A2A/agent adapters. MCP uses `actor: mcp:<id>` and `meta.via = "mcp"`; scope refusals log `mcp.denied`. Reads stay unlogged, same rule the routes follow. `GET /api/v1/sys/audit`
  reads it (session-gated); there is deliberately **no MCP tool** for it, or a
  compromised token could check whether it had been noticed.

## Install/update requests from an AI agent
When a user points an agent at this repository and asks to install or update MSO, the agent must use
`scripts/install.sh` / `mso update`, not hand-roll a competing setup. The installer is also the backward-
compatible bridge for old installations that predate `mso update` and Settings → Update MSO: it detects the
active service checkout, preserves `.env.local` + `~/.mso`, and updates in place. Never create a second
install beside an owned service or reset dirty/diverged source. End with `mso doctor` and health proof.
Credential prompts remain hidden/STDIN; tell the user where to create/store a required key, never put it
on argv or in an agent transcript.

## CLI (`bin/mso`) — the web UI is only one frontend
`bin/mso` reaches the same `/api` surface from a shell — every route has a named verb
(enforced by a test in `bin/mso.test.ts`), plus `doctor`, `completion` and `--base`.
`scripts/install.sh` verifies and launches `scripts/install-core.sh`; the core symlinks
it to `~/.local/bin/mso` and symlinks `claude-skills/*` into `~/.claude/skills/`
(every committed directory under `claude-skills/`, including `/mso-skill-authoring`).
`mso -h` lists every verb; `mso api <METHOD> <path> [json]` is
the escape hatch for anything without a named verb.
- **Every CLI caller must send `Origin: <base>`.** `proxy.ts` blocks mutating `/api`
  that cannot prove same-origin; a browser proves it with `Sec-Fetch-Site`, and the
  documented fallback is an `Origin` whose host matches `Host`. Without it login
  itself 403s `cross_origin_blocked` — before any device check, so the error looks
  like an approval problem and is not.
- One shared CLI device id lives in `~/.mso/cli.device.id` (auto-created, approve
  once with `mso approve $(cat ~/.mso/cli.device.id)`). `audit.js` and
  `image-editor.sh` read the same file — do not reintroduce per-script hardcoded ids.
- Local verbs (`-h`, `approve`, `devices`, `device role`, `service`, `build`) can use the
  private device store/systemd directly where documented, so recovery still works while the service is down.

## Local dev
```bash
bun install
bun run svelte:install          # frontend/svelte dependencies (frozen lockfile)
cp .env.example .env.local      # set OS_LOGIN_PASSWORD + OS_SESSION_SECRET
bun run typecheck
bun run dev                     # Svelte 5 desktop at :3000 (mock data by default)
node scripts/approve-device.js <deviceId> "my device" --role owner   # bootstrap login
```

## Package manager: Bun runs the server (migrated from pnpm 2026-08-03)
`bun.lock` is committed; `pnpm-lock.yaml` is gone. Prod `ExecStart` is
`bun scripts/server.mjs`. `.nvmrc` and `engines.node` pin the tool runtime:
`tsc`, `eslint`, and `vitest` carry `#!/usr/bin/env node` shebangs, which
`bun run` honours, so those tools still execute under Node. `node-pty` is built
against that ABI. `scripts/lib/ts-alias-loader.mjs` remains so a Node process can
resolve `@/*` and `.ts` imports. Bun reads `tsconfig.json` paths and skips the loader.
The locked node-gyp cache in `scripts/install/node-gyp.sh` is the one step that still
calls `npm ci`.
- **`bun run test`, NEVER `bun test`.** The builtin runner shadows the script, ignores
  `vitest.config.mts`, and exits 0 having run nothing — `verify` goes green testing zero
  files. Same trap in `.github/workflows/ci.yml`.
- **`frontend/svelte` has its own `bun.lock` and toolchain.** Use the root scripts
  (`svelte:install`/`svelte:check`/`svelte:build`/`svelte:e2e`); do not run `bun test` or
  `bun install` inside `frontend/svelte` from CI. Its unit suite is `node --experimental-strip-types
  --test tests/*.test.ts`, and `svelte:check` runs `svelte-kit sync` + `svelte-check` first.
- **`node-pty` must stay in `trustedDependencies`.** No Linux prebuild → it compiles at
  install; bun skips lifecycle scripts for untrusted packages. `lib/host/pty.ts` (re-exported
  through `lib/host/terminal-api.ts`) is imported by the `/api/v1/term/*` services
  (`lib/host/term-service.ts`, `lib/host/term-stream-service.ts`) and MCP PTY tools
  (`lib/mcp/tools-pty.ts`), so a skipped build breaks Terminal, MCP PTY tools, and the
  native-module gate (it is no longer eagerly loaded by every `/api/v1` route). After ANY
  dependency change: `node -e "require('node-pty')"` before building.
- **Never `bunx`/`bun x` in a deploy or CI script** — unlike `pnpm exec` it downloads a
  missing package and runs it. Call `node_modules/.bin/<tool>` directly.
- `unrs-resolver`/`protobufjs` postinstalls stay blocked (both work from prebuilt
  binaries). Don't "fix" the `bun pm untrusted` warning. `sharp` used to be a third
  entry here; 0.35 dropped its install script, so it no longer appears at all.
- `lib/host/cleanup.ts`'s pnpm-store card stays — other repos on this box still use it.

<!-- antislop:start -->
## antislop

UI, copy, people, mobile layout, and code-comment work is filtered by antislop before it ships.

- Core filter, read first: `antislop` skill
- UI and visual: `antislop-ui`
- Copy and text: `antislop-copywriting`
- People, contrast, keyboard: `antislop-human`
- Mobile and responsive: `antislop-layoutmobile`
- Code comments: `antislop-code`

Hard gates that already apply to this repo, so a review will reject a change that breaks them:

- No em dash in user-visible strings. Comments and docs are out of scope.
- No fabricated numbers, testimonials, or security claims.
- Every interactive element has real behaviour; no dead controls.
- Text meets WCAG AA contrast; the repo gate is `node scripts/check-contrast.mjs`.
- Both shipped themes must work.

Design direction lives in `DESIGN.md`. Read it before any UI work. If it is absent, say so and treat the result as a draft without direction.

If a rule and a task conflict, name the rule and ask. Do not silently override either one.
<!-- antislop:end -->
