# MSO v2 Audit Cleanup, Gate Alignment & Tier 1 Parity

Executed across 14 isolated parallel OpenCode V2 (`conextlab/deepseek-v4.1-flash-1017`) worktree
subagents and consolidated onto `feat/mso-v2-audit-cleanup-parity` from `origin/main` (`37ddbd51`).

## Summary of Changes

### 1. Proxy Parity, PWA & Build-Meta Fixes
- Aligned `frontend/svelte/tooling/backend-proxy.mjs` and `rust-shell/crates/mso-shell-core/src/proxy.rs`
  across 91 exact `/api/*` routes and 4 route-family prefixes (`/api/oauth/`, `/api/v1/features/`,
  `/api/v1/shell-apps/`, `/api/v1/managed-apps/`), plus `/oauth/authorize` forwarding in `server.rs`.
- Fixed `GET /api/v1/fs/zip`, added `DELETE /api/memory`, and updated `scripts/check-proxy-parity.mjs`.
- Unified `build-meta.json` (`sha`, `buildSha`, `buildId`, `mode`, `builtAt`, `assets`) between
  `frontend/svelte/tooling/public-assets.mjs` and `scripts/server.mjs`, excluding `*.md` files from
  packaged public assets.
- Restored `/sw.js -> /api/sw` rewrite in `lib/http/router.ts`, icon entries in `manifest.webmanifest`
  and `frontend/svelte/src/app.html`, and browser-only SW registration in `routes/+layout.svelte`.

### 2. Dead Code, Scripts, Styles & Gate Blind-Spots
- Removed dead V1 backend modules (`lib/os-api/`, `lib/agent/host-tools/`, dead `lib/ai/` and
  client `lib/appearance/` modules, `app/external-open.ts`, `oauth-navigation.ts`, `lib/path.ts`,
  `lib/workflow/store.ts`, `lib/host/index.ts`, etc.) and migrated remaining callers to SSOT contracts.
- Retired `os-browser/` (migrated Playwright scripts to `@playwright/test`), deleted `app/globals.css`,
  `components.json`, `global.d.ts`, unmounted Svelte shell components/duplicate CSS, and 7 unused brand assets.
- Fixed `ControlCenter.svelte` dark toggle (`darkActive`) and removed the inert volume slider.
- Fixed `scripts/post-deploy-smoke.sh`, `scripts/test-features.mjs` (`node:test` for Svelte),
  `scripts/seed-mso-password.mts`, and renamed `scripts/lib/promote-next-build.sh` to `promote-build.sh`.
- Retargeted `scripts/check-contrast.mjs` to `frontend/svelte/src/styles.css` (dark `--accent-text: #0b0b0f`
  for WCAG AA), extended `import-graph.mjs`/`check-cycles.mjs` to `.svelte` and `$lib/`, computed all
  `check-features.mjs` ratchets, recalibrated `bundle-budget.json` to Svelte 5, updated
  `security/codex-components.json` and `.github/dependabot.yml`.

### 3. Documentation & V2 Instructions Alignment
- Deleted 6 obsolete handovers/audits, consolidated `docs/WORKSPACE-GUIDE.md`, and archived 4 pre-V2 plans.
- Rewrote `CLAUDE.md`, `AGENTS.md`, `frontend/AGENTS.md`, `CONTRIBUTING.md`, `SECURITY.md`,
  `.mso/KNOWLEDGE.md`, `DESIGN.md`, `LICENSES/THIRD-PARTY-NOTICES.md`, `docs/FRONTEND-CONTRACT.md`,
  `docs/UI-UX-FOUNDATION.md`, `docs/SVELTE-IMPLEMENTATION.md`, and 3 `claude-skills/` for Svelte 5 + Rust Shell.

### 4. Tier 1 Feature Parity Restorations
- **Terminal:** `@xterm/xterm` (`^6.0.0`) + `@xterm/addon-fit` VT100 emulation with raw SSE output,
  serialized input, resize observer, dynamic light/dark theme sync, and sticky Ctrl/Alt mobile keybar.
- **App Store & Extensions:** Connect External App, Import Manifest, Discovery/SSH probe, Custom Domain
  binding, inline uninstall confirm, and MCP Extension Installer (`/api/v1/project-mcp`).
- **Settings:** Restored A2A section (`/api/v1/a2a`), Account Avatar upload/reset (`/api/auth/account/icon`),
  OpenAI OAuth connect/poll (`/api/oauth/openai`), Project MCP UI, and Auto-lock preference (`/api/prefs`).
- **Managed Apps:** Restored Backup Rollback/Restore (`/api/v1/managed-apps/[id]/update`), Remote/SSH Probe
  (`/api/v1/managed-apps/probe`), and Embedded Proxy View (`/api/v1/managed-apps/[id]/session`).

## Follow-ups & Deferred Scope
- Wire `WorkspaceRoot.svelte` idle-timer consumer for the persisted `autoLockMinutes` preference.
- Tier 2 & Tier 3 V1 parity items (Assistant CRUD/approvals, n8n setup/embeds, Reel Editor video render,
  `/monitor` + Slice Resources, `/install`, Hot Corners, App Switcher, Notification Center, Widget Picker, Live Wallpapers).
- Live Chromium visual QA and interactive PTY (`vim`/`htop`) verification against a running server.

## Landing record (2026-11-29)

Merged as **#409**, squash `c8ced31a`, on top of `37ddbd51`. 274 files, +9911 / -9697.

Two defects surfaced only in CI and were fixed before the merge, both in the agent pre-PR gate rather
than in product code:

1. `scripts/pr-preflight.sh` scanned the worktree directly, so a local `frontend/svelte/.svelte-kit/`
   build made Semgrep time out on bundled chunks. CI scans a fresh checkout and was always clean.
   Fixed with the committed `.semgrepignore` (generated output only) plus `--timeout 60
   --timeout-threshold 0` so large tracked docs stay in the scan set instead of being skipped.
2. `scripts/pr-preflight.test.ts` asserted the exact string `--strict --error /src`, which pinned the
   runner's argument order and broke on the timeout flags. It now asserts each flag individually,
   keeping CI parity without freezing the command line.

Final evidence at `ea2f5c6f`: 13/13 checks green, 0 unresolved threads, `pr:local` PASS,
`pr:security` PASS (Semgrep 0 findings over 3230 targets, ShellCheck clean), `cargo test --workspace`
84 passed, full gate including 33/33 slices and 6 browser journeys PASS.
