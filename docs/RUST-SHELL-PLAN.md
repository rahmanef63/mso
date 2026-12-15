# Hybrid Svelte + Rust Shell Plan

> **Implementation contract & post-cutover record (2026-11-24).**
> **Next.js and React have been completely removed from `main`** (pre-removal checkpoint archived to private repo `rahmanef63/mso-nextjs-checkpoint`).
> **Svelte 5 (`frontend/svelte/`, [current module coverage](./MIGRATION-STATUS.md), 5 OS shells, Files/Workflows SVG/Settings)** + **zero-Next Web Fetch API runtime (`lib/http/`, `scripts/server.mjs`)** + **Rust Shell (`rust-shell/`, Stages R0/R2/R4 100%, Stage R3 62 route policies + `/healthz`)** are now the sole repository architecture (`node_modules` shrunk from ~1.5 GiB to 289 MiB). Remaining item, in progress: real-device iPhone PWA proof. Stage R1 bundles and the Stage R3 cockpit cutover landed on 2026-12-13.

## 1. Progress percentage tracker (formula-based, 2026-11-22)

Progress is computed strictly from weighted milestone gates (never guessed from line counts):

### A. Svelte Static Frontend Track (weight in hybrid program: 60%)

| Milestone | Weight | Status | Completion | Weighted |
|---|---|---|---|---|
| Increment 1: Static entry + monitor probe + `shell-bridge` | 10% | Merged on `main` (PR #285) + audited | 100% | 10.0% |
| Increment 2: Auth/devices/CSRF (2A) + managed-host/OAuth/MCP edge + Onboarding/Account/Password (2B) | 15% | **Done (100%)** | 100% | 15.0% |
| Increment 3: AppShell window manager + URL sync + crash isolation + Files + Terminal | 25% | **Done (100%)** | 100% | 25.0% |
| Increment 4: All 33 slices + 5 OS chromes + 10 AppShell features + deep UI parity | 35% | **Done (100%):** **33 / 33 slices**, **10 / 10 AppShell features**, **5 / 5 OS chromes**, `LazyWindowBody` + `LazyModals`, Files search/copy/move UI, Workflows SVG topology, 4-tab Settings | 100% | 35.0% |
| Increment 5: Runtime selector + same-host benchmark + cutover drill + iOS PWA + live Next cutover | 15% | **Cutover drill + iOS PWA + runbook landed (60%):** `scripts/hybrid-runtime.mjs`, `scripts/bench-hybrid-same-host.mjs`, `scripts/cutover-drill.mjs` (SHA-256 `~/.mso` immutability), `manifest.webmanifest` + safe-area insets + `pwa-a11y.test.ts`, and [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md) verified. The cockpit hostname reaches the Rust shell. A real-device iPhone proof is in progress. | 60% | 9.0% |
| **Total Svelte Track** | **100%** | **Inc. 1-4 (100%) + Inc. 5 drill/bench/PWA/runbook (60%)** | **94.0%** | **94.0%** |

### B. Rust Shell & Native Desktop Track (weight in hybrid program: 40%)

| Stage | Weight | Status | Completion | Weighted |
|---|---|---|---|---|
| **R0:** `mso-shell-core` + loopback static host + asset jail + nonce CSP | 15% | **Done (100%)** | 100% | 15.0% |
| **R1:** Tauri v2 native desktop client (`rust-shell/desktop-tauri/` + `mso-shell-core::desktop`) | 25% | **Done (100%).** Linux session, deb, and AppImage on 2026-12-13, then tag `desktop-v2026-12-13-4` uploaded linux, macOS arm64, and Windows x86_64 bundles. The score lives in [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md). | 100% | 25.0% |
| **R2:** Auth/CSRF/body/cookie (R2A) + managed-app split-origin, OAuth/MCP/A2A, & WebSocket tunnel (R2B) | 25% | **Done (100%)** | 100% | 25.0% |
| **R3:** Retire `next-server` + `scripts/server.mjs` in production (62 route policies + `/healthz` + SSE + WS) | 20% | **Done (100%).** Production-host cutover drill passed on 2026-12-13. The public cockpit hostname is served by `mso-shell-host` and proxies the API to Bun. | 100% | 20.0% |
| **R4:** Selective native host primitives (aligned with [`NATIVE-HOST-RELAY.md`](./NATIVE-HOST-RELAY.md)) | 15% | **Done (100%):** opt-in `--native-metrics` (`/api/v1/sys/stats` + `/api/v1/sys/processes` via `sys_metrics.rs` & `sys_procs.rs`) and `--native-fs-root` (`/api/v1/fs/{list,read,search,usage}` via `fs_jail.rs` blocking `.env`/`.ssh`/`.mso` and symlinks) tested in Chromium with a synthetic authority | 100% | 15.0% |
| **Total Rust Shell Track** | **100%** | **R0 + R1 + R2 + R3 + R4 complete (100%)** | **100%** | **100%** |

### C. Combined Hybrid Program

- **Progression:** `12.0%` -> `22.4%` -> `39.8%` -> `47.6%` -> `52.1%` -> `56.3%` -> `62.2%` -> `69.7%` -> `74.9%` -> `80.9%` -> `87.8%` -> `90.2%` -> `95.2%` -> **96.4%** (2026-12-13).
- **Formula:** `0.60 * 94.0% + 0.40 * 100%` = **96.4%**.
- **Remaining 3.6% (real device):**
  - **Increment 5 iPhone PWA proof:** the cockpit hostname now reaches `mso-shell-host`, which proxies to Bun on port 4005. A real-device iOS standalone check is in progress, so Svelte stays 94.0%.

### What runs in the default deployment

**This is the current state, not a target.** A default install runs the Bun server, not Rust.

| Layer | Default deployment | How it is selected |
|---|---|---|
| HTTP runtime | **Bun** (`bun scripts/server.mjs --hostname 0.0.0.0 --port 4005`) | `MSO_RUNTIME` unset, so `scripts/hybrid-runtime.mjs` resolves the default `"bun"` |
| UI | **Svelte 5 static build** (`frontend/svelte/build/`) served by that Bun process | always on `main` |
| Rust shell host | **`[not enabled]`** | launch with `bun run start:rust` |

Every Rust-shell RSS/latency number in this document is a standalone `mso-shell-host` process
**[measured in isolation]**, not what a default install runs. Measured on the reference host at
`main` `340d2821` (2026-12-01):

```sh
pgrep -f mso-shell-host                        # (empty) -> Rust shell is not running
echo "${MSO_RUNTIME:-<unset>}"                 # <unset> -> default runtime is "next"
ss -ltnp | grep 4005                           # node,pid=<PID>
ps -o rss= -p <PID>                            # 217.6 MiB live Node RSS
```

The isolated figures, re-measured the same day for comparison:

```sh
./rust-shell/target/release/mso-shell-host --port 4199 --assets frontend/svelte/build --api-origin http://127.0.0.1:4005
ps -o rss= -p <pid>                            # 3.47 MiB idle, 2.51 MiB after 5 HTML requests
curl -s -o /dev/null -w '%{time_starttransfer}\n' http://127.0.0.1:4199/   # p50 0.903 ms over 20 samples
```

### Run the Rust host

MSO v0.3.0 streams static assets from disk, keeping large images and bundles out of
the Rust process heap. HTML uses a separate response path. Run from a source checkout
with frontend dependencies, Bun and a stable Rust toolchain installed. Use Cargo's default
target directory. In one terminal, build and start the application API on loopback.

```sh
bun run svelte:build
bun run build:rust
bun run start --hostname 127.0.0.1 --port 4005
```

In a second terminal, run `bun run start:rust`. Visit `http://127.0.0.1:4174/healthz`
and then `http://127.0.0.1:4174/`. Keep Bun running. The Rust host forwards an
allowlist of routes to Bun. Use the Bun endpoint for the full API and MCP.
`MSO_RUNTIME=hybrid` selects a plan in `scripts/hybrid-runtime.mjs`. A supervisor
or the command above must launch the binary. Keep native filesystem and metrics
handlers disabled on authenticated deployments. See the [cutover checks](./CUTOVER-RUNBOOK.md).

### Static asset memory measurement

On Linux x86_64 with rustc 1.100.1, run
`python3 rust-shell/bench-static.py rust-shell/target/release/mso-shell-host`.
The script starts a fresh release binary five times per method and records median
peak resident memory from `/proc/<pid>/status` (VmHWM). Each run overlaps two requests
for the same synthetic 8 MiB asset. A second build of the parent revision with the
same toolchain supplies the baseline.

| Rust process | Before (673621b5) | Streaming |
|---|---:|---:|
| GET | 17,664 KiB | 1,496 KiB |
| HEAD | 9,672 KiB | 1,464 KiB |

The measurement excludes Bun, the browser, kernel buffers and page cache.
A typical smaller asset yields a smaller difference. This test measures memory
under a specific load and cannot predict total deployment RAM.

### API coverage

| Fact | Evidence |
|---|---|
| `ROUTE_POLICIES` in `rust-shell/crates/mso-shell-core/src/proxy.rs` forwards matching paths over `std::net::TcpStream` to `api_origin` | The current policy count is only in [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md). Re-check with `node scripts/check-proxy-parity.mjs`. |
| Route-file counts and which paths Rust answers itself | [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md). That file is the only place those counts are written. |
| Native Linux metrics require a live Bun session. Native file reads are fixture-only. | `rust-shell/crates/mso-shell-core/src/server.rs` `try_handle_native_api`; the [cutover guide](./CUTOVER-RUNBOOK.md#3-opt-in-stage-r4-native-flags) distinguishes the session probe from data requests |
| Everything else proxies. A request to the Rust host for `/api/health` returns the Node payload | `curl http://127.0.0.1:4201/api/health` -> `{"status":"ok","service":"mso","buildSha":"340d2821",...}` |

**Consequence for memory.** A hybrid deployment's RSS is the Node backend **plus** ~2.5-3.5 MiB for
the shell process, not 2.6 MiB. "~99% RSS reduction" is true only of the shell process measured
alone, which is what the benchmark harness does. It is not a deployment figure.

Measured on the maintainer reference host (8 CPU / 32 GB, `main` `340d2821`, 2026-12-01):

| Measurement | Rust shell host | Node live (`:4005`) |
|---|---|---|
| Idle RSS | 2,460-3,564 KiB (2.4-3.5 MiB) across runs | 218 MiB |
| cgroup memory | n/a (ad-hoc process) | 235 MiB |
| Startup until first health answer | 9.4-22 ms | n/a (service already up) |
| Health probe p50 | 0.74-10.1 ms (`/healthz`, host- and sample-dependent) | 2.91-3.2 ms (`/api/health`) |
| Root document TTFB p50 | 0.68-1.06 ms | 3.45-4.1 ms |

The ranges are real: the same host produced 0.74 ms and 10.1 ms for `/healthz` in separate runs,
so treat the sub-millisecond figure as a warm-cache best case rather than a constant. What does not
vary is the direction: **static asset TTFB is several times faster through Rust**, and **total
memory does not drop** while Node stays resident. Native `/proc` and jailed `fs` reads also skip
Node entirely.


### D. Codebase language & scope breakdown (after Next.js/React removal, 2026-11-24)

GitHub Linguist counts git-tracked bytes across the whole repository. With 1,112 legacy Next.js/React files (~3.56 MiB) removed, TypeScript remains the largest share purely because the backend API, MCP server, and 902 test suites are intentionally TypeScript:

| Codebase area | Tracked size | Role |
|---|---:|---|
| `lib/` + `app/api/` (Domain, 127 MCP tools, Agent, Auth, Workflows, AppDeck, `lib/http/`) | ~7.0 MiB | **Intentionally TypeScript/Bun** (business logic, 128 API/MCP/OAuth/A2A routes, zero-Next HTTP router, and tests) |
| `scripts/` + `bin/` (CLI, E2E, CI, Ops, Managed App adapters) | ~3.3 MiB | Shell, Node/Bun tooling, and test harnesses |
| `frontend/svelte/` (Svelte 5 static UI — 22 modules) | ~882 KiB | ~477 KiB `.ts` stores/clients + ~346 KiB `.svelte` (~3.03% of tracked code) |
| `rust-shell/` (`mso-shell-core` + `mso-shell-host` + Tauri scaffold) | ~383 KiB | 19 zero-crate `.rs` files (~3.28% of tracked code) compiled into a **607 KiB** static binary **[measured live]** (`stat -c%s` = 621,976 bytes on `main` `340d2821`; the older `~598 KiB` figure predates this build) |
| Legacy Next.js / React (`frontend/slices/`, `components/`, `next.config.mjs`) | **0 B (removed)** | Archived to private checkpoint repo `rahmanef63/mso-nextjs-checkpoint` |

## 2. Why hybrid instead of a full Rust rewrite

Measured MSO baselines in [`MSO-MIGRATION.md`](./archive/MSO-MIGRATION.md) and
[`BENCH-BEFORE.md`](./archive/BENCH-BEFORE.md) show two separate bottlenecks:

1. **Client UI latency is hydration-bound, not server-bound.** Live API TTFB is 4-8 ms and HTML
   TTFB is 10-14 ms, while cold Slow 4G + 4x CPU desktop LCP is 3.0-3.2 s because of ~910 KiB
   raw (270.8 KiB gzip) first-load JS (47.9% Next+React). **Svelte 5 static output** cuts
   first-load JS to **139.6 KiB raw (-84.7%)** **[single route entry]**. That is one route entry,
   not the app's whole first load: the shipped `build/_app/immutable` tree is 67 JS chunks at
   **1,777 KiB raw / 548 KiB gzip** (`gzip -6`, measured 2026-12-01 on `main` `340d2821`).
2. **Server footprint is runtime-bound.** The live Next cockpit uses ~284 MiB idle RSS
   (`next-server` 110 MiB + `scripts/server.mjs` 174 MiB) and ~1.4-1.6 GiB `node_modules`. The
   compiled zero-dependency Rust host `mso-shell-host` measures **536 KiB** binary **[measured in
   isolation]**, **2.75 ms** startup ready **[measured in isolation]**, **0.46 ms** HTML+CSP TTFB
   (p50) **[measured in isolation]**, **0.48 ms** jailed FS search (p50) **[measured in isolation]**,
   and **2.6 MiB idle / 2.8-3.0 MiB active RSS** (**~99% RSS reduction** vs Next.js) **[measured in
   isolation]**. The RSS figures are a standalone `mso-shell-host` process. The hybrid runtime is
   not enabled in the default deployment; the live service runs Node at ~217 MiB RSS (see
   [What runs in the default deployment](#what-runs-in-the-default-deployment)).

## 3. Target hybrid architecture (one UI -> Web/PWA + Native Desktop)

```mermaid
flowchart LR
  UI["Shared Static UI (frontend/svelte/build, 33 lazy chunks + LazyModals)"]
  Web["Browser / iOS PWA (HTTPS)"]
  Desktop["Native Desktop App (rust-shell/desktop-tauri + profiles.rs + mso-shell-core::desktop)"]
  Core["rust-shell/crates/mso-shell-core (Origin, Asset Jail, CSP Nonce, CSRF, Managed Hosts, WS+SSE, /healthz, --native-metrics, --native-fs-root)"]
  Host["MSO Host Runtime (Linux / WSL2 / Lima / VPS)"]

  UI --> Web
  UI --> Desktop
  Desktop --> Core
  Web --> Core
  Core -->|"Loopback HTTP/WS/SSE or Remote HTTPS"| Host
```

## 4. Phased Rust shell roadmap

| Stage | Scope | Status | Prerequisites & acceptance gates |
|---|---|---|---|
| **R0** | **Rust shell core & loopback static host** (`mso-shell-core` + `mso-shell-host`, zero external crates). | **Done (100%)** | `RUSTFLAGS="-D warnings" cargo test --workspace`, `cargo build --release`. |
| **R1** | **Tauri v2 native desktop client shell** (`rust-shell/desktop-tauri/` + `mso-shell-core::desktop`): multi-profile `profiles.rs`, `tauri.conf.json`, least-privilege `capabilities/default.json`, `build-desktop.workflow.yml.example`, cross-layer `desktop-contract.test.ts`. | **Done (100%).** Linux, macOS arm64, and Windows x86_64 bundles uploaded from `desktop-v2026-12-13-4`. | Real Linux/macOS/Windows bundle uploads. Current Tauri 2.13 needs Rust 1.92 or newer plus WebKitGTK 4.1 on Linux. Bundles are unsigned. |
| **R2** | **CSRF depth-2, bounded bodies (`413`), multi `Set-Cookie`, split-origin managed hosts, OAuth/MCP/A2A passthrough, WebSocket tunnel.** | **Done (100%)** | Rust unit/loopback tests + live Chromium smoke. |
| **R3** | **62 route policies + `/healthz` + GET/POST SSE + WS + `scripts/hybrid-runtime.mjs` fail-safe selector & zero-conversion rollback plan.** | **Done (100%).** Production-host drill passed. The cockpit hostname is served by `mso-shell-host`. | Same-host live cutover and rollback drill on the production host. |
| **R4** | **Opt-in native host primitives** (`--native-metrics` for `/api/v1/sys/stats` + `/api/v1/sys/processes` via `sys_metrics.rs` & `sys_procs.rs`, and `--native-fs-root` for `/api/v1/fs/{list,read,search,usage}` via `fs_jail.rs` with credential denylist & symlink escape guard). | **Done (100%, live Chromium & benchmark verified)** | Live Chromium & `bench-hybrid-same-host.mjs` PASS with `upstreamCallsDuringNative: 0`. |

## 5. Same-host measured benchmark & progression (2026-11-22)

Captured on Linux x86_64 (`16 CPUs`, `20,000 MiB RAM`, `rustc 1.99.1`, `node v24.22.2`, `bun 1.4.2`)
via `node scripts/bench-hybrid-same-host.mjs`, `node scripts/cutover-drill.mjs`, and `bun run test:rust-host` against synthetic fixtures:

| Live Svelte 5 + Bun + Rust Shell (`mso-shell-host`) walkthrough | Measured same-host benchmark scorecard |
|---|---|
| ![Svelte 5 + Bun + Rust Shell live walkthrough](./media/svelte-rust-perf.gif) | ![Svelte 5 + Bun + Rust Shell benchmark scorecard](./media/hybrid-svelte-rust-bench.webp) |

| Measurement | Next.js baseline | Hybrid Svelte + Rust Shell (2026-11-22) |
|---|---|---|
| Server binary / runtime footprint | ~1.5 GiB `node_modules` | **598 KiB** stripped Rust binary (`0` external crates) **[measured live]** (re-measured 607 KiB on 2026-12-01) |
| Idle / active host `VmRSS` | ~284 MiB idle | **2.56 MiB idle / 2.80 MiB active** (**-99.1% RSS**) **[measured in isolation]** |
| Cold startup ready time | ~2,000-4,000 ms | **3.30 ms** **[measured in isolation]** |
| HTML + CSP Nonce TTFB (p50 / p95) | 10-14 ms | **0.253 ms / 0.735 ms** (**~47x faster**) **[measured in isolation]** |
| Native Rust `fs_jail` search (p50 / p95) | Node fs walk | **0.289 ms / 0.498 ms** (`0` Node calls, `.env` blocked) **[measured in isolation]** |
| Native Rust `sys_metrics` + `sys_procs` | Node `/proc` | **51.54 ms p50** (real CPU, RAM, root Disk & `/proc/net/dev`, `0` Node calls) **[measured in isolation]** |
| First-load JS (cold `perf:probe`) | ~910 KiB raw | **140.0 KiB raw** (**-84.7%**) across 33 lazy slice chunks + `LazyModals` **[single route entry]** |
| Automated test suite | n/a | **70 / 70 Rust** (`+ 4/4 profiles.rs`) + **178 / 178 Svelte** + Chromium E2E + live Rust native FS/metrics/procs smoke + automated cutover/rollback drill **PASS** |

**Read the RSS and latency rows as `[measured in isolation]`.** They describe a standalone
`mso-shell-host` process started against the same asset tree, which is how the benchmark harness
measures it. The default deployment does not run that process; it runs the Node runtime at
~217 MiB live RSS. See [What runs in the default deployment](#what-runs-in-the-default-deployment).

## 6. Explicit boundaries and non-goals

- Next.js and React have been removed from `main`; running deployments upgrade explicitly via `mso update` / service restart per [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md).
- `rust-shell/` binds strictly to `127.0.0.1`, keeps `/api/v1/exec/run` and `/api/v1/editor/exec` blocked (`404`), proxies `/api/config` cleanly for Settings/About, and never widens CORS, cookie domains, or public binds.
- No desktop client binary claim is valid until built and verified on target OS hosts (Linux/macOS/Windows).

## 7. Local verification commands

```sh
# 1. Rust core & host binary (zero external crates)
cd rust-shell && RUSTFLAGS="-D warnings" cargo test --workspace && cargo build --release --bin mso-shell-host

# 2. Svelte static build + 172 unit tests + Chromium E2E + audit
bun run svelte:check && bun run svelte:build && bun run svelte:e2e && bun run svelte:audit

# 3. Rust host with synthetic authorization (--native-metrics + --native-fs-root) + Chromium + Same-host benchmark + Cutover preflight
(cd frontend/svelte && bun run test:rust-host)
node scripts/bench-hybrid-same-host.mjs
node scripts/hybrid-runtime.mjs --check --runtime=hybrid --rust-bin=rust-shell/target/release/mso-shell-host --assets=frontend/svelte/build --api-origin=http://127.0.0.1:4005
```
