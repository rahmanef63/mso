# 2026-12-17 — MSO x ArtCraft Complete (AC20-R1) Local CLI & Universal Preview

## Summary

Implemented the local CLI-only ArtCraft Complete (20/20 apps) runtime, VEA pure-code-first router, single-active-job cgroup v2 RAM guard, MCP V3 `mso_apps` typed actions (preserving the 20-tool public catalog), `/api/v1/artcraft/*` fail-closed HTTP routes, and lazy-loaded Universal Preview Svelte 5 viewer integrated into File Manager and Media Viewer.

## Key Implementation Files

- Shared contracts & 20-app versioned manifest: `lib/artcraft/types.ts`, `manifest-core.ts`, `manifest-extra.ts`, `manifest-data.ts`, `manifest.ts`, `paths.ts`.
- Safe tar & idempotent installer: `lib/artcraft/tar-safe.ts`, `lib/artcraft/installer.ts`.
- Single-job queue & delegated cgroup v2 RAM budget: `lib/artcraft/memory-budget.ts`, `lib/artcraft/queue.ts`.
- Pure-code engine, deterministic VEA router & scoped preview cache: `lib/artcraft/pure-code.ts`, `lib/artcraft/router.ts`, `lib/artcraft/preview-cache.ts`.
- Typed P0-P5 fixed-argv adapters & service layer: `lib/artcraft/adapters-p0-p1.ts`, `lib/artcraft/adapters-p2-p5.ts`, `lib/artcraft/adapters.ts`, `lib/artcraft/service.ts`, `lib/artcraft/preview-service.ts`.
- Auth, audit, HTTP routes, MCP V3: `lib/agent/server.ts`, `lib/contracts/audit.ts`, `app/api/v1/artcraft/**/route.ts`, `lib/mcp/v3/tools-v3-artcraft.ts`, `lib/mcp/v3/tools-v3-apps-browser.ts`, `lib/mcp/v3/tools-v3-help.ts`.
- Universal Preview UI: `frontend/svelte/src/lib/media/UniversalPreview.svelte`, `universal-preview-api.ts`, `universal-preview-sanitize.ts`, `universal-preview-formats.ts`, wired lazily into `FilesPreviewPane.svelte`, `FilesQuickLook.svelte`, and `MediaStage.svelte`.
- Documentation: `docs/ARTCRAFT.md`, `docs/README.md`.

## Verification

- Installed and verified 20/20 official Linux x86-64 ArtCraft CLIs locally in gitignored `.mso/artcraft/` with SHA-256 archive and binary verification, idempotent second-pass cache reuse, `ldd` dep checks, and real P0-P5 operations under `systemd-run --user --scope` cgroup v2 hard limits.
- Verified controlled 32 MiB cgroup v2 OOM kill (`OOM_KILLED`, clean reap), strict serialization of concurrent jobs, zero idle ArtCraft PIDs, cross-project cache isolation, desktop + mobile Playwright browser E2E with screenshots, and repo gates (`typecheck`, `lint`, `check-architecture`, `check-features`, `check-docs`, `check-contrast`, Svelte check + tests).
