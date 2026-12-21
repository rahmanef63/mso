# Migration status

This file is the only place that states how far the Svelte and Rust cutover is.
README and [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md) link here. Do not copy the
counts into a second doc.

## Target from 2026-12-21

MSO moves to two runtimes only: Svelte 5 for the UI and Rust for the server. The Bun
API retires route group by route group, as [`RUST-PORT.md`](./RUST-PORT.md) describes.
The hybrid milestones below record how the shell got here; they are not the end state.

## Historical milestone score (2026-12-13)

The [hybrid plan](./RUST-SHELL-PLAN.md) recorded these weighted milestones.
The source and proxy inventory below is independent of physical device acceptance
and the current state of any deployed host.

| Track | Weight | Completion | Weighted |
|---|---|---|---|
| Svelte static UI | 60% | 94.0% | 56.4% |
| Rust shell and desktop | 40% | 100% | 40.0% |
| **Program** | **100%** |  | **96.4%** |

The Svelte track credited increments 1–4 and 60% of increment 5 for the
cutover drill, PWA manifest and runbook. The remaining 3.6 program points
require the [physical iPhone checks](./CUTOVER-RUNBOOK.md#43-ios-safari-standalone-pwa).
Verify standalone navigation, safe areas in both orientations, session persistence
through relaunch and SSE recovery after suspension on the device.

The Rust score credits R0 through R4. Bun still serves the API on `127.0.0.1:4005`.

On 2026-12-12 the Linux desktop crate was compiled and tested. Rust 1.100.1
and WebKitGTK 4.1 were used because Tauri 2.13 does not build on the Rust 1.83
that still compiles the zero-dependency shell workspace. `cargo test` in
`rust-shell/desktop-tauri` passed 13 tests, and `cargo build` produced the
debug binary.

On 2026-12-13 that debug binary opened a 1280x820 MSO window on Linux, and
`cargo tauri build` produced `MSO_0.1.0_amd64.deb` (3.20 MiB) and
`MSO_0.1.0_amd64.AppImage` (78.34 MiB). The same day, tag
`desktop-v2026-12-13-4` at `1cd5dd8d` finished green for all three runners
([run 49017423115](https://github.com/rahmanef63/mso/actions/runs/49017423115)):
`mso-desktop-linux-x86_64` (227,092,453 bytes), `mso-desktop-macos-arm64`
(7,363,154 bytes), and `mso-desktop-windows-x86_64` (2,981,385 bytes). Those
uploads are the R1 bundles, so R1 is 100%. On 2026-12-13 the production
laptop passed `node scripts/cutover-drill.mjs` (`cutoverVerified`,
`rollbackVerified`, `upstreamNativeCalls: 0`). That drill routed the public cockpit through
`mso-shell-host` on `127.0.0.1:4174` to Bun on `127.0.0.1:4005`.

## What the tree is

The inventory covers tracked sources in this revision. Run the commands below after updating the tree.
GitHub Languages counts source bytes across the repository, including tests and tooling.
Svelte components also use TypeScript for typed state, API clients and shared business logic.
The Integrations shell and standalone manager share Svelte provider navigation. The MCP widget
and manager pages without the built module retain the DOM fallback.

| Surface | Count | Reading |
|---|---|---|
| `frontend/svelte/src/**/*.svelte` | 263 | Svelte 5 UI source |
| `*.tsx` / `*.jsx` under `frontend`, `app`, `lib`, `scripts` | 0 | React UI is gone |
| `react`, `react-dom` and `next` | absent | root and Svelte manifests and resolved Bun packages |
| files importing `next/server`, `next/headers`, or `next/dist/...` | 0 | handlers import `lib/http/mso-fetch.ts` |
| `server-only` marker | 0 | the empty shim and its imports are gone |
| `export const runtime` / `export const dynamic` on routes | 0 | the router never read them |
| `app/**/route.ts` | 136 | Bun Web Fetch handlers |
| `app/api/v1/**/route.ts` | 97 | current host API |
| `rust-shell/crates/**/*.rs` | 36 | shell host, CLI, the `mso-server` port and tests |

`/api/v1` stays. Cleaning "v1" means the deleted `frontend/slices` React tree.
Deleting the host API would remove Files, Terminal, and MCP.

## What a default install runs

| Layer | Default | Rust |
|---|---|---|
| HTTP process | Bun `scripts/server.mjs` | start the [Rust host](./RUST-SHELL-PLAN.md#run-the-rust-host) separately |
| UI bytes | Svelte 5 static build | Streams the same build with compression negotiation, ETags and byte ranges |
| API | Web Fetch route modules | 2 metrics paths after Bun authorization, 4 filesystem paths in fixtures only |

Those 6 paths, all inside `try_handle_native_api` in
`rust-shell/crates/mso-shell-core/src/server.rs`:

- `--native-metrics`: `/api/v1/sys/stats`, `/api/v1/sys/processes`
- `--native-fs-root`: `/api/v1/fs/list`, `/api/v1/fs/read`, `/api/v1/fs/search`, `/api/v1/fs/usage`

Keep `--native-fs-root` disabled on real hosts. Bun denies native filesystem access
while root and rate-limit policies differ. See the [cutover guide](./CUTOVER-RUNBOOK.md#3-opt-in-stage-r4-native-flags).

Write, copy, delete, upload, exec,
terminal, auth, and MCP still run on the Bun process until their
[port step](./RUST-PORT.md#steps) lands. `fs/*` as a whole is not native.
Hybrid memory is the Bun process plus the shell, not a Rust-only process.

The Rust host has 118 route policies. The Svelte dev proxy shares 109 of
them. Nine are specific to Rust (six protocol routes and three integration
documents). The proxies include the [ArtCraft viewer](./ARTCRAFT.md) endpoints.
The parity check also verifies exclusions. Seven handlers remain on Bun only.

- `/api/internal/socket-policy`, `/api/v1/exec/run`, `/api/v1/editor/exec`
- `/api/v1/artcraft`, `/api/v1/artcraft/capabilities`, `/api/v1/artcraft/install`, `/api/v1/artcraft/jobs`

## How to recount

```sh
git ls-files 'frontend/svelte/src/**/*.svelte' | wc -l
git ls-files '*.tsx' '*.jsx' | wc -l
git ls-files 'app/**/route.ts' | wc -l
git ls-files 'app/api/v1/**/route.ts' | wc -l
git ls-files 'rust-shell/crates/**/*.rs' | wc -l
node scripts/check-proxy-parity.mjs --verbose
bun run test scripts/framework-migration.test.ts
```
