# Hybrid Svelte + Rust Shell Plan

> The default installer starts the Bun Web Fetch server and serves the Svelte 5 build.
> With the optional `mso-shell-host`, Rust serves the same UI, handles a few cockpit
> operations itself and forwards allowlisted requests to Bun. The separate Axum
> [backend port](./RUST-PORT.md) is not the installed application server.
> [Migration status](./MIGRATION-STATUS.md) has the current route counts and proxy exclusions.
> The milestone scores and benchmarks below describe earlier shell drills, **not** the
> percentage of backend routes in Rust or the state of a particular deployment today.

## 1. Progress percentage tracker (formula-based, 2026-11-22)

This historical score uses weighted milestone gates, not lines of code, handler counts or a probe of a running host:

### A. Svelte Static Frontend Track (weight in hybrid program: 60%)

| Milestone | Weight | Status | Completion | Weighted |
|---|---|---|---|---|
| Increment 1: Static entry + monitor probe + `shell-bridge` | 10% | Merged on `main` (PR #285) + audited | 100% | 10.0% |
| Increment 2: Auth/devices/CSRF (2A) + managed-host/OAuth/MCP edge + Onboarding/Account/Password (2B) | 15% | **Done (100%)** | 100% | 15.0% |
| Increment 3: AppShell window manager + URL sync + crash isolation + Files + Terminal | 25% | **Done (100%)** | 100% | 25.0% |
| Increment 4: All 33 slices + 5 OS chromes + 10 AppShell features + deep UI parity | 35% | **Done (100%):** **33 / 33 slices**, **10 / 10 AppShell features**, **5 / 5 OS chromes**, `LazyWindowBody` + `LazyModals`, Files search/copy/move UI, Workflows SVG topology, 4-tab Settings | 100% | 35.0% |
| Increment 5: Runtime selector + same-host benchmark + cutover drill + iOS PWA + cockpit cutover | 15% | **Cutover drill + iOS PWA + runbook landed (60%):** `scripts/hybrid-runtime.mjs`, `scripts/bench-hybrid-same-host.mjs`, `scripts/cutover-drill.mjs` (SHA-256 `~/.mso` immutability), `manifest.webmanifest` + safe-area insets + `pwa-a11y.test.ts`, and [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md) verified. The cockpit hostname reaches the Rust shell. A real-device iPhone proof is in progress. | 60% | 9.0% |
| **Total Svelte Track** | **100%** | **Inc. 1-4 (100%) + Inc. 5 drill/bench/PWA/runbook (60%)** | **94.0%** | **94.0%** |

### B. Rust Shell & Native Desktop Track (weight in hybrid program: 40%)

| Stage | Weight | Status | Completion | Weighted |
|---|---|---|---|---|
| **R0:** `mso-shell-core` + loopback static host + asset jail + nonce CSP | 15% | **Done (100%)** | 100% | 15.0% |
| **R1:** Tauri v2 native desktop client (`rust-shell/desktop-tauri/` + `mso-shell-core::desktop`) | 25% | **Done (100%).** Linux session, deb, and AppImage on 2026-12-13, then tag `desktop-v2026-12-13-4` uploaded linux, macOS arm64, and Windows x86_64 bundles. The score lives in [`MIGRATION-STATUS.md`](./MIGRATION-STATUS.md). | 100% | 25.0% |
| **R2:** Auth/CSRF/body/cookie (R2A) + managed-app split-origin, OAuth/MCP/A2A, & WebSocket tunnel (R2B) | 25% | **Done (100%)** | 100% | 25.0% |
| **R3:** Serve the cockpit through Rust with Bun as the API upstream (route policies + `/healthz` + SSE + WS) | 20% | **Done (100%).** Production-host cutover drill passed on 2026-12-13. The public cockpit hostname is served by `mso-shell-host` and proxies the API to Bun. | 100% | 20.0% |
| **R4:** Selective native host primitives (aligned with [`NATIVE-HOST-RELAY.md`](./NATIVE-HOST-RELAY.md)) | 15% | **Done (100%):** opt-in `--native-metrics` (`/api/v1/sys/stats` + `/api/v1/sys/processes` via `sys_metrics.rs` & `sys_procs.rs`) and `--native-fs-root` (`/api/v1/fs/{list,read,search,usage}` via `fs_jail.rs` blocking `.env`/`.ssh`/`.mso` and symlinks) tested in Chromium with a synthetic authority | 100% | 15.0% |
| **Total Rust Shell Track** | **100%** | **R0 + R1 + R2 + R3 + R4 complete (100%)** | **100%** | **100%** |

### C. Combined Hybrid Program

- **Progression:** `12.0%` -> `22.4%` -> `39.8%` -> `47.6%` -> `52.1%` -> `56.3%` -> `62.2%` -> `69.7%` -> `74.9%` -> `80.9%` -> `87.8%` -> `90.2%` -> `95.2%` -> **96.4%** (2026-12-13).
- **Formula:** `0.60 * 94.0% + 0.40 * 100%` = **96.4%**.
- **Remaining 3.6% (real device):**
  - **Increment 5 iPhone PWA proof:** the cockpit hostname now reaches `mso-shell-host`, which proxies to Bun on port 4005. A real-device iOS standalone check is in progress, so Svelte stays 94.0%.

### What runs in the default deployment

A fresh install [starts Bun](../scripts/install/service.sh). A supervisor may also run the
Rust cockpit in front of Bun. Neither case selects the experimental Axum server for app routes.

| Layer | Default deployment | How it is selected |
|---|---|---|
| HTTP runtime | **Bun** (`bun scripts/server.mjs --hostname 0.0.0.0 --port 4005`) | `MSO_RUNTIME` unset, so `scripts/hybrid-runtime.mjs` resolves the default `"bun"` |
| UI | **Svelte 5 static build** (`frontend/svelte/build/`) served by that Bun process | always on `main` |
| Rust shell host | **`[not enabled]`** | launch with `bun run start:rust` |

Every Rust-shell RSS/latency number in this document is a standalone `mso-shell-host` process
**[measured in isolation]**, not what a default install runs. The following historical Node comparison predates the Bun default. It was recorded at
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
allowlist of requests, including MCP, to Bun. Use the Bun origin for its Web Fetch API,
not for cockpit-only endpoints: `GET/POST /api/v1/alfa/peers` requires the Rust host.
`MSO_RUNTIME=hybrid` selects a plan in `scripts/hybrid-runtime.mjs`; a supervisor or
the command above must launch the binary. Ordinary hybrid startup requires neither native
flag. Do not enable native filesystem reads outside an isolated fixture.
See the [cutover checks](./CUTOVER-RUNBOOK.md).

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
| A [Rust proxy policy](../rust-shell/crates/mso-shell-core/src/proxy.rs) permits forwarding to Bun; it does not implement the upstream method. | [Migration status](./MIGRATION-STATUS.md) distinguishes route templates, explicit HTTP methods and allowlist entries. Re-check with `node scripts/check-proxy-parity.mjs --verbose`. |
| `mso-shell-host` serves `GET/HEAD /healthz`. It forwards application `/api/health` to Bun. | [Cockpit dispatcher](../rust-shell/crates/mso-shell-core/src/server.rs). The separate development [Axum router](../rust-shell/crates/mso-server/src/lib.rs) implements its own `GET /api/health`; it is not used as the cockpit upstream by default. |
| `GET/POST /api/v1/alfa/peers` is a native cockpit adapter, not a normal proxy entry or an Axum route. | [Peer handler](../rust-shell/crates/mso-shell-host/src/peers/mod.rs) and [registry](../rust-shell/crates/mso-shell-host/src/peers/registry.rs): Rust checks consent and receipts; Bun supplies live identity, registration and A2A delivery. |
| Native Linux metrics require an upstream authorization check; native filesystem reads are fixture-only. Both flags default off. | [Host configuration](../rust-shell/crates/mso-shell-host/src/main.rs) and [cutover guide](./CUTOVER-RUNBOOK.md#3-opt-in-stage-r4-native-flags). |

**Memory accounting.** Measure Bun and the Rust process together for hybrid deployments.
The earlier shell-only RSS reduction excludes the API backend.

### Historical Node comparison

The reference host had 8 CPUs and 32 GB of memory at `340d2821` on 2026-12-01.

| Measurement | Rust shell host | Node live (`:4005`) |
|---|---|---|
| Idle RSS | 2,460-3,564 KiB (2.4-3.5 MiB) across runs | 218 MiB |
| cgroup memory | n/a (ad-hoc process) | 235 MiB |
| Startup until first health answer | 9.4-22 ms | n/a (service already up) |
| Health probe p50 | 0.74-10.1 ms (`/healthz`, host- and sample-dependent) | 2.91-3.2 ms (`/api/health`) |
| Root document TTFB p50 | 0.68-1.06 ms | 3.45-4.1 ms |

The same host recorded 0.74 ms and 10.1 ms for `/healthz` in separate runs.
These historical values do not measure the current Bun deployment.

### D. Codebase language & scope breakdown (after Next.js/React removal, 2026-11-24)

The following is the **historical inventory**, not today's route count, tool count, dependency list
or build size. After the removal of 1,112 Next.js/React files (~3.56 MiB), GitHub Linguist
still counted TypeScript from the backend, tooling and 902 test suites. These are tracked
bytes, not the fraction of requests executed by any runtime.

| Codebase area | Tracked size | Role |
|---|---:|---|
| `lib/` + `app/api/` (Domain, 127 MCP tools, Agent, Auth, Workflows, AppDeck, `lib/http/`) | ~7.0 MiB | **TypeScript/Bun at that revision:** business logic, then 128 API/MCP/OAuth/A2A routes, zero-Next HTTP router and tests. For current scope see [migration status](./MIGRATION-STATUS.md). |
| `scripts/` + `bin/` (CLI, E2E, CI, Ops, Managed App adapters) | ~3.3 MiB | Shell, Node/Bun tooling, and test harnesses |
| `frontend/svelte/` (Svelte 5 static UI — 22 modules) | ~882 KiB | ~477 KiB `.ts` stores/clients + ~346 KiB `.svelte` (~3.03% of tracked code) |
| `rust-shell/` (`mso-shell-core` + `mso-shell-host` + Tauri scaffold) | ~383 KiB | 19 `.rs` files in the then dependency-free shell prototype (~3.28% of tracked code) compiled into a **607 KiB** static binary **[measured live]** (`stat -c%s` = 621,976 bytes on `main` `340d2821`; the older `~598 KiB` figure predates this build) |
| Legacy Next.js / React (`frontend/slices/`, `components/`, `next.config.mjs`) | **0 B (removed)** | Archived to private checkpoint repo `rahmanef63/mso-nextjs-checkpoint` |

## 2. Why hybrid instead of a full Rust rewrite

> Superseded on 2026-12-21: the backend now moves to Rust as well. See
> [`RUST-PORT.md`](./RUST-PORT.md). This section records why the hybrid shell came first.

The historical baselines in [`MSO-MIGRATION.md`](./archive/MSO-MIGRATION.md) and
[`BENCH-BEFORE.md`](./archive/BENCH-BEFORE.md) measured two separate bottlenecks:

1. **Client UI latency is hydration-bound, not server-bound.** Live API TTFB is 4-8 ms and HTML
   TTFB is 10-14 ms, while cold Slow 4G + 4x CPU desktop LCP is 3.0-3.2 s because of ~910 KiB
   raw (270.8 KiB gzip) first-load JS (47.9% Next+React). **Svelte 5 static output** cuts
   first-load JS to **139.6 KiB raw (-84.7%)** **[single route entry]**. That is one route entry,
   not the app's whole first load: the shipped `build/_app/immutable` tree is 67 JS chunks at
   **1,777 KiB raw / 548 KiB gzip** (`gzip -6`, measured 2026-12-01 on `main` `340d2821`).
2. **Server footprint is runtime-bound.** At that time the Next cockpit used ~284 MiB idle RSS
   (`next-server` 110 MiB + `scripts/server.mjs` 174 MiB) and ~1.4-1.6 GiB `node_modules`. The
   then dependency-free Rust host `mso-shell-host` measured **536 KiB** binary **[measured in
   isolation]**, **2.75 ms** startup ready **[measured in isolation]**, **0.46 ms** HTML+CSP TTFB
   (p50) **[measured in isolation]**, **0.48 ms** jailed FS search (p50) **[measured in isolation]**,
   and **2.6 MiB idle / 2.8-3.0 MiB active RSS** (**~99% RSS reduction** vs Next.js) **[measured in
   isolation]**. The figures are for the standalone shell; the comparison service then ran
   Node (~217 MiB RSS). They do not measure today's Bun service or the combined hybrid stack.
   See [What runs in the default deployment](#what-runs-in-the-default-deployment).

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

These R0–R4 rows record the completed scope of that **shell program**, not the later
[application server port](./RUST-PORT.md#steps).

| Stage | Scope | Status | Prerequisites & acceptance gates |
|---|---|---|---|
| **R0** | **Rust shell core & loopback static host** (`mso-shell-core` + `mso-shell-host`, no external crates at R0). | **Done (100%)** | `RUSTFLAGS="-D warnings" cargo test --workspace`, `cargo build --release`. |
| **R1** | **Tauri v2 native desktop client shell** (`rust-shell/desktop-tauri/` + `mso-shell-core::desktop`): multi-profile `profiles.rs`, `tauri.conf.json`, least-privilege `capabilities/default.json`, `build-desktop.workflow.yml.example`, cross-layer `desktop-contract.test.ts`. | **Done (100%).** Linux, macOS arm64, and Windows x86_64 bundles uploaded from `desktop-v2026-12-13-4`. | Real Linux/macOS/Windows bundle uploads. Current Tauri 2.13 needs Rust 1.92 or newer plus WebKitGTK 4.1 on Linux. Bundles are unsigned. |
| **R2** | **CSRF depth-2, bounded bodies (`413`), multi `Set-Cookie`, split-origin managed hosts, OAuth/MCP/A2A passthrough, WebSocket tunnel.** | **Done (100%)** | Rust unit/loopback tests + live Chromium smoke. |
| **R3** | **Cockpit route policies + `/healthz` + GET/POST SSE + WS + `scripts/hybrid-runtime.mjs` fail-safe selector & zero-conversion rollback plan.** | **Done (100%).** The production-host drill served the cockpit through `mso-shell-host`. | Same-host live cutover and rollback drill on the production host. |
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
measured it. The ~217 MiB Node service was a historical comparator, not today's default.
For a hybrid deployment measure both Rust and Bun. See [What runs in the default deployment](#what-runs-in-the-default-deployment).

## 6. Explicit boundaries and non-goals

- Next.js and React have been removed from `main`; running deployments upgrade explicitly via `mso update` / service restart per [`CUTOVER-RUNBOOK.md`](./CUTOVER-RUNBOOK.md).
- `rust-shell/` binds strictly to `127.0.0.1`, keeps `/api/v1/exec/run` and `/api/v1/editor/exec` blocked (`404`), proxies `/api/config` cleanly for Settings/About, and never widens CORS, cookie domains, or public binds.
- No desktop client binary claim is valid until built and verified on target OS hosts (Linux/macOS/Windows).

## 7. Local verification commands

```sh
# 1. From repository root: test the locked Rust workspace and build the cockpit host
(cd rust-shell && RUSTFLAGS="-D warnings" cargo test --workspace --locked && cargo build --release --locked --bin mso-shell-host)

# 2. Svelte checks, build, browser E2E and static audit
bun run svelte:check && bun run svelte:build && bun run svelte:e2e && bun run svelte:audit

# 3. Rust host with synthetic authorization (--native-metrics + --native-fs-root) + Chromium + Same-host benchmark + Cutover preflight
(cd frontend/svelte && bun run test:rust-host)
node scripts/bench-hybrid-same-host.mjs
node scripts/hybrid-runtime.mjs --check --runtime=hybrid --rust-bin=rust-shell/target/release/mso-shell-host --assets=frontend/svelte/build --api-origin=http://127.0.0.1:4005
```
