# Migration status

This file is the only place that states how far the Svelte and Rust cutover is.
README and [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md) link here. Do not copy the
counts into a second doc.

Counted on 2026-12-11, on top of `main` `f6fac241`, after the `next/server` alias was removed and the HTTP process moved to Bun. Two scores are not the same thing.

## Gate score: 95.2%

The hybrid program still uses the weights in [`RUST-SHELL-PLAN.md`](./RUST-SHELL-PLAN.md).
Those weights did not move on this recount.

| Track | Weight | Completion | Weighted |
|---|---|---|---|
| Svelte static UI | 60% | 94.0% | 56.4% |
| Rust shell and desktop | 40% | 97.0% | 38.8% |
| **Program** | **100%** |  | **95.2%** |

Svelte is 94% because increments 1 to 4 are done and increment 5 is 60%
(cutover drill, PWA manifest, and the runbook exist; the live `mso.service`
switch and a real-device iPhone check do not).

Rust is 97.0% because R0, R1, R2, and R4 are done, and R3 production
retirement of the Bun host is 85%.

The remaining 4.8 program points are the live host switch and the real-device
iPhone check. They are not a claim that 95% of requests run in Rust.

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
uploads are the R1 bundles, so R1 is 100%. The live `mso.service` switch was
not done. The default host is still Bun, so R3 stays 85% and Rust stays 97.0%.

## What the tree is

| Surface | Count | Reading |
|---|---|---|
| `frontend/svelte/src/**/*.svelte` | 221 | UI source |
| `*.tsx` / `*.jsx` under `frontend`, `app`, `lib`, `scripts` | 0 | React UI is gone |
| `next` in root `package.json` | absent | Next.js the package is gone |
| files importing `next/server`, `next/headers`, or `next/dist/...` | 0 | handlers import `lib/http/mso-fetch.ts` |
| `server-only` marker | 0 | the empty shim and its imports are gone |
| `export const runtime` / `export const dynamic` on routes | 0 | the router never read them |
| `app/**/route.ts` | 129 | Bun Web Fetch handlers |
| `app/api/v1/**/route.ts` | 90 | current host API, not the old React app |
| `rust-shell/crates/**/*.rs` | 17 | shell host, not the API |

`/api/v1` stays. Cleaning "v1" means the deleted `frontend/slices` React tree.
Deleting the host API would remove Files, Terminal, and MCP.

## What a default install runs

| Layer | Default | Rust |
|---|---|---|
| HTTP process | Bun `scripts/server.mjs` | off unless `MSO_RUNTIME=hybrid` |
| UI bytes | Svelte 5 static build | none |
| API | the 129 route modules | 6 paths, and only with flags |

Those 6 paths, all inside `try_handle_native_api` in
`rust-shell/crates/mso-shell-core/src/server.rs`:

- `--native-metrics`: `/api/v1/sys/stats`, `/api/v1/sys/processes`
- `--native-fs-root`: `/api/v1/fs/list`, `/api/v1/fs/read`, `/api/v1/fs/search`, `/api/v1/fs/usage`

That is 6 of 129 route modules (4.7%). Write, copy, delete, upload, exec,
terminal, auth, and MCP stay on the Bun process. `fs/*` as a whole is not native.
Hybrid memory is the Bun process plus the shell, not a Rust-only process.

Proxy parity was re-run on 2026-12-12 (`node scripts/check-proxy-parity.mjs`).
Rust policies are 115. The dev allowlist shares 106 of them. Nine paths are
Rust-only: the six machine-protocol routes, plus the three integration HTML
documents. App route handlers are still 129. Three routes stay unlisted on
purpose: `/api/v1/exec/run`, `/api/v1/editor/exec`, and
`/api/internal/socket-policy`.

## How to recount

```sh
find frontend/svelte/src -name '*.svelte' | wc -l
find frontend app lib scripts -name '*.tsx' -o -name '*.jsx' | wc -l
find app -name route.ts | wc -l
find app/api/v1 -name route.ts | wc -l
find rust-shell/crates -name '*.rs' | wc -l
```
