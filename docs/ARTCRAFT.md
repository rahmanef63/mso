# MSO x ArtCraft Complete (20 Local CLIs & Universal Preview)

Current reference for the local CLI-only ArtCraft Complete integration and Universal Preview surface in MSO.

## Choosing a tool

- For a manual task open Jellykit Tools from the launcher. Its local catalog opens the selected tool in a separate tab. MSO sends no project files to Jellykit. See [Jellykit](JELLYKIT-EMBED.md).
- For automation use `mso_apps` with `artcraft.execute`. Leave `app_id` and `prefer_engine` unset. Standard PNG, JPEG and WebP conversion, resize and thumbnail jobs run locally with Sharp. Thumbnails default to a 320 px long edge. Use `output_path` or `params.outputFormat` and request a distinct destination. For capability checks specify the target with `output_format` (HTTP query `outputFormat`).
- For previews use Universal Preview in Files or Media Viewer, or `artcraft.preview`. Images use a capped WebP preview. MP3, WAV and Ogg use the original audio bytes in the scoped cache. Preview links require authorization. Repeated opens reuse cached results.
- All 20 specialist CLIs remain on demand for agents. Layered outputs such as PSD still use PhotoCraft. Explicit CLI selection and high fidelity retain the RAM gate. Combining a CLI ID and a pure-code-only request is rejected. The CLI budget excludes external browser tabs.

### Viewer routes

The Svelte dev proxy and optional Rust host forward GET requests for
`/api/v1/artcraft/preview`, `/api/v1/artcraft/preview/artifact` and
`/api/v1/artcraft/jobs/{id}`. The viewer can cancel one job with DELETE.
Bun enforces authorization and job ownership. The Rust proxy retains its
4 MiB buffered response limit. Use the Bun endpoint for HTTP catalog,
capabilities, installation and job submission.

## Architecture & Principles

- **Pure-code first (VEA policy):** CSV/TSV inspection, JSON formatting/query, simple SVG sanitization, standard image resize/preview (via `sharp`, capped at 1920px long edge), text/Markdown/EML inspection, and cached preview reads run in-process with zero ArtCraft subprocess spawns.
- **On-demand ArtCraft CLIs only:** All 20 Linux x86-64 binaries live on disk under `MSO_ARTCRAFT_DIR` (defaults to `<checkout>/.mso/artcraft`, gitignored). Zero daemons, zero warm pools, zero background timers, and zero idle ArtCraft processes when not working.
- **Single active job per machine:** Cross-request/cross-worker exclusive lock (`queue/active.lock`) plus FIFO queue serializes execution strictly one CLI at a time, with fixed typed argv (`shell: false`), isolated staging `cwd`, minimal scrubbed env (zero secrets), and full process-tree reaping.
- **Hard RAM budget:** Combined runtime cap 2048 MiB; dynamic worker ceiling at most 700 MiB (`min(700, remainingCombined, memAvailable - 256, cgroupHeadroom - 256)`). Enforced via delegated `systemd-run --user --scope -p MemoryMax=<N>M -p MemorySwapMax=0 -p TasksMax=64`. If hard limits are unavailable, jobs block rather than claiming guaranteed compliance.
- **Universal Preview & scoped cache:** One lazy-loaded Svelte 5 viewer (`frontend/svelte/src/lib/media/UniversalPreview.svelte`) integrated into File Manager and Media Viewer. Cache keys include `(tenantId, projectId, sourceSha256, revision, toolVersion, options)`. Artifacts require authorization on every read and survive process restarts.

## Installation (CLI-only, Idempotent)

- **Via HTTP API (Owner role):** `POST /api/v1/artcraft/install` with `{ "all": true }` or `{ "appId": "photocraft" }`. Pass `{ "verifyOnly": true, "appId": "photocraft" }` to re-verify hashes and shared-library deps.
- **Via MCP V3 (`mso_apps`, `exec` scope):**
  - `mso_apps` with `action: "artcraft.list"` (read, zero binary spawn)
  - `mso_apps` with `action: "artcraft.capabilities"` (read, zero binary spawn)
  - `mso_apps` with `action: "artcraft.install"`, `all: true` or `app_id: "<id>"` (exec)
  - `mso_apps` with `action: "artcraft.execute"`, `artcraft_action: "edit|convert|inspect|preview|build|generate"` (write)
  - `mso_apps` with `action: "artcraft.status"` (read) / `artcraft.cancel` (write)
  - `mso_apps` with `action: "artcraft.preview"` (read for cached/pure-code; `generate: true` requires write scope)

## Preview Caps & Safety Guards

- Images: long edge capped at `1920 px`.
- Video / FilmCraft: single poster frame capped at `540p`; full video render is blocked on preview paths.
- TextureCraft: capped at `128 px` resolution.
- SVG / HTML: active content (`<script>`, `on*`, `<foreignObject>`, `<iframe>`, `javascript:`) stripped server-side and client-side; served with `Content-Security-Policy: sandbox` and `X-Content-Type-Options: nosniff`.
- MailCraft: restricted to local `.eml`/`.mbox` files only.
- Craft Anything: restricted to read-only inspection (`capabilities`/`commands`), never executes target code.

## Disabling, Troubleshooting & Rollback

- **Disable ArtCraft execution:** Pass `preferEngine: "pure-code"` or remove/move `MSO_ARTCRAFT_DIR` (pure-code previews continue functioning with zero CLI spawns).
- **Tampered hash / missing asset (`HASH_MISMATCH` / `MISSING_ASSETS`):** Re-run idempotent install for that `appId`; the installer reuses the verified archive cache in `downloads/` and performs an atomic swap with `.bak` rollback.
- **Memory guard blocked (`MEMORY_BUDGET_BLOCKED`):** Check `GET /api/v1/artcraft` `memory` telemetry. Verify `systemd-run --user --scope -p MemoryMax=64M true` succeeds, lower preview resolution/scale, or route heavy jobs to an authorized WSL worker.
- **Stale lock after crash:** `recoverCrashedJobs()` marks dead-PID running jobs `CRASH_RECOVERED` and removes stale `queue/active.lock`.
- **Full rollback:** Delete `MSO_ARTCRAFT_DIR` (`.mso/artcraft`) to remove all installed binaries, caches, and staging dirs without affecting MSO core or `~/.mso`.
