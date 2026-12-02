# 2026-12-02: Vitest per-file hotspot profiling (speed/04)

## Why

Lane 4 profiles per-file durations across the full Vitest suite (`npx vitest run --reporter=json`)
on a quiet 8-core host at HEAD `52435f38` to determine whether suite time is spread uniformly across
900 files or concentrated in a small set of slow files. No test source files were modified.

## Full-suite summary

- **Host:** 8 CPU cores, starting load average `1.59, 1.35, 1.11`.
- **Cold baseline (`--reporter=dot`):** `107.35s` Vitest duration (`108.63s` wall), 900 files / 5,851 tests, 900 workers (~173ms startup each; Vitest estimates ~19.30s saved with `isolate: false`). Note: 3 tests in `lib/forge/forge.test.ts` failed before running `scripts/provision-forge-sandbox.sh` in the fresh worktree.
- **Warm JSON run (`--reporter=json`):** `102.17s` wall clock, 900 files / 5,851 tests.
- **Sum of per-file durations:** `495.49s` across 900 files.
- **Distribution:** median file **49ms**, p90 **1,147ms**; **641 / 900 files (71.2%)** finish in under 200ms and **734 / 900 (81.6%)** in under 500ms.
- **Concentration:**
  - **Top 5 files:** `119.37s` (**24.1%** of total file time)
  - **Top 10 files:** `180.07s` (**36.3%**)
  - **Top 20 files:** `232.99s` (**47.0%**)
  - **Top 50 files:** `320.69s` (**64.7%**)

Because #1 alone takes `37.61s` serially inside one file, wall clock cannot drop below ~38s regardless
of worker count or sharding until the top gateway/update suites are optimized or split.

## Top 20 slowest test files

| Rank | File | Duration | Tests | Share of 495.49s |
|---:|---|---:|---:|---:|
| 1 | `scripts/mso-gateway-app-route.test.ts` | 37.61s | 8 | 7.6% |
| 2 | `scripts/mso-gateway-boundaries.test.ts` | 24.88s | 5 | 5.0% |
| 3 | `scripts/mso-gateway-app-route-recovery.test.ts` | 22.53s | 7 | 4.5% |
| 4 | `scripts/mso-gateway.test.ts` | 18.36s | 13 | 3.7% |
| 5 | `scripts/mso-update.test.ts` | 15.99s | 10 | 3.2% |
| 6 | `scripts/mso-gateway-recovery.test.ts` | 15.51s | 5 | 3.1% |
| 7 | `scripts/mso-gateway-state.test.ts` | 14.71s | 7 | 3.0% |
| 8 | `lib/host/fs-enumeration.test.ts` | 12.98s | 2 | 2.6% |
| 9 | `lib/workflow/schedule-runtime.test.ts` | 9.60s | 11 | 1.9% |
| 10 | `scripts/mso-service-update.test.ts` | 7.90s | 9 | 1.6% |
| 11 | `lib/mcp/store-security.test.ts` | 7.67s | 7 | 1.5% |
| 12 | `scripts/mso-heartbeat.test.ts` | 6.31s | 23 | 1.3% |
| 13 | `lib/managed-apps/job-child.test.ts` | 5.85s | 5 | 1.2% |
| 14 | `scripts/mso-gateway-lifecycle.test.ts` | 5.65s | 6 | 1.1% |
| 15 | `scripts/mso-gateway-web.test.ts` | 5.18s | 3 | 1.0% |
| 16 | `bin/mso-doctor.test.ts` | 4.83s | 10 | 1.0% |
| 17 | `scripts/mso-gateway-stop-update-lock.test.ts` | 4.61s | 2 | 0.9% |
| 18 | `lib/host/project-continuation.test.ts` | 4.28s | 6 | 0.9% |
| 19 | `scripts/audit.test.ts` | 4.28s | 20 | 0.9% |
| 20 | `lib/agent/artifacts.test.ts` | 4.27s | 15 | 0.9% |
| **Total** | **Top 20 files** | **232.99s** | **174** | **47.0%** |

Eleven of the top 25 slowest files are `scripts/mso-gateway*.test.ts` suites.

## Root-cause code analysis of the top 5 files

### 1. `scripts/mso-gateway-app-route.test.ts` (37.61s, 8 tests)

- **Forced 10s wall-clock sleep (12.68s single test):** Line 108 sets
  `MSO_GATEWAY_PUBLIC_READY_SECONDS: "10"` for the negative test ("never connects") because
  `scripts/lib/gateway-app-route-reload.sh:78` hard-rejects any value below `10`
  (`must be an integer from 10 to 120`), burning 10 full seconds in a `sleep 0.2` poll loop.
- **Repeated full gateway + Node stub startups (~16s):** Seven tests each call `namedFixture()`
  (lines 12-31), which writes a Node-based fake `cloudflared` (`#!/usr/bin/env node`), spawns
  `scripts/mso-gateway start`, and then runs 1-2 synchronous `spawnSync(GATEWAY, ["app-route", ...])`
  calls. The three `it.each` rejection tests (lines 117-126, `6.77s` combined) each boot a full
  gateway even though they verify config and state remain untouched.
- **Proposed fixes and estimated savings:**
  - Allow a lower test-only readiness timeout (e.g., `>= 1s` or `MSO_GATEWAY_READY_TIMEOUT_MS` in
    test mode): **~9s saved** on the 12.68s timeout test.
  - Share one `beforeAll` named gateway across the 3 non-mutating `it.each` rejection tests:
    **~5-6s saved**.
  - Replace the `#!/usr/bin/env node` fake `cloudflared` with POSIX `#!/bin/sh`: **~3-4s saved**.
  - **Total estimated saving: ~17-19s** (37.61s -> ~19s, cutting the single-file critical path in half).

### 2. `scripts/mso-gateway-boundaries.test.ts` (24.88s, 5 tests)

- **Forced 10s wall-clock sleep (12.03s single test):** Line 61 passes
  `MSO_GATEWAY_PUBLIC_READY_SECONDS: "10"` into `scripts/lib/gateway-cloudflare-edge.sh:58-68`,
  which enforces a minimum of `10` seconds and runs `sleep 1` per retry until expiry.
- **6 sequential gateway start/stop subprocesses (9.99s test):** Lines 31-44 serially run
  `start` x 3 and `stop` x 3 across three scopes (two loopback ports + one copied checkout), each
  spawning a Node fake `cloudflared` and polling readiness.
- **Proposed fixes and estimated savings:**
  - Allow `MSO_GATEWAY_PUBLIC_READY_SECONDS=1` (or sub-second test poll interval) in
    `gateway-cloudflare-edge.sh`: **~9s saved**.
  - Run the 3 independent scope `start` and `stop` commands concurrently with async `spawn` +
    `Promise.all` and use a `#!/bin/sh` fake `cloudflared`: **~5-6s saved**.
  - **Total estimated saving: ~14-15s** (24.88s -> ~10s).

### 3. `scripts/mso-gateway-app-route-recovery.test.ts` (22.53s, 7 tests)

- **Heavy per-test setup (`interruptedSwap`, lines 17-41):** All 7 tests call `interruptedSwap()`,
  which starts a live named gateway with a Node fake `cloudflared`, spawns a second Node replacement
  process (line 33) and kills it, then executes `spawnSync(GATEWAY, ["app-route", "ensure", ...])`.
- **5 redundant gateway boots in `it.each` (10.38s combined):** Lines 75-85 test 5 mismatched
  receipt fields (`root`, `scopeId`, `configPath`, `tunnelId`, `replacement`). All 5 assert
  `state.json` is unchanged and the original connector stays alive, yet each boots a brand-new
  gateway + replacement process.
- **Proposed fixes and estimated savings:**
  - Share one `interruptedSwap()` fixture across the 5 non-mutating `it.each` receipt-mismatch tests
    (rewriting `recordFile` per case): **~7-8s saved**.
  - Switch fake `cloudflared` to `#!/bin/sh`: **~2-3s saved**.
  - **Total estimated saving: ~9-11s** (22.53s -> ~12s).

### 4. `scripts/mso-gateway.test.ts` (18.36s, 13 tests)

- **Process-spawn density:** All 13 tests spawn `scripts/mso-gateway` or `bin/mso` via `spawnSync`/
  `execFileSync`, plus Node fake `cloudflared`. `runs a temporary HTTPS gateway` (`7.19s`) runs 5
  sequential gateway invocations (`start`, `url`, `status`, `web --print`, `stop`).
- **1s probe sleep (`3.09s` DoH test):** Line 49 enables `MSO_GATEWAY_SKIP_PUBLIC_PROBE: "0"`,
  hitting `gateway-cloudflare-edge.sh:68` (`sleep 1`).
- **Proposed fixes and estimated savings:**
  - Replace Node fake `cloudflared` in `scripts/mso-gateway-test-fixture.ts` with `#!/bin/sh`
    (eliminates Node V8 startup on every gateway test across all 11 gateway suites): **~4-5s saved**
    in this file (and ~20-30s cumulative across all `mso-gateway-*.test.ts`).
  - Support a test-mode probe interval (e.g. `0.05s` instead of `1s`) in
    `gateway-cloudflare-edge.sh`: **~1-2s saved**.
  - **Total estimated saving: ~5-7s** (18.36s -> ~12s).

### 5. `scripts/mso-update.test.ts` (15.99s, 10 tests)

- **120 `git` subprocesses in `fixture()` (lines 49-55):** Every test runs 12 synchronous `git`
  commands (`init`, `config` x 2, `add`, `commit`, `init --bare`, `remote add`, `push`, `add`,
  `commit`, `push`, `reset --hard`) = 120 `git` forks across 10 tests, plus `git fetch`/`clone`
  inside `scripts/mso-update`.
- **Intentional fixed sleeps in concurrency tests (1.6s pure sleep):** Lines 192 and 210 pass
  `installDelayMs: 700` and `installDelayMs: 900`, which run `sleep 0.7` and `sleep 0.9` in the
  fake `bun` binary (line 71).
- **Proposed fixes and estimated savings:**
  - Create one template `(repo, remote.git)` once in `beforeAll` and copy it with `fs.cpSync` per
    test: **~4-5s saved**.
  - Replace `installDelayMs` sleeps with a file/FIFO gate (fake `bun` writes a ready marker and
    waits for a release file): **~1.4s saved** and removes load-sensitive race windows.
  - **Total estimated saving: ~5.5-6.5s** (15.99s -> ~10s).

## Combined impact estimate

Applying the top-5 fixes alone removes **~50-58s of cumulative file CPU time** (~11% of the entire
900-file suite) and drops the #1 single-file wall-clock floor from **37.61s to ~19s**.
