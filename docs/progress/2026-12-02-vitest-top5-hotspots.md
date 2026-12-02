# 2026-12-02: Top-5 Vitest hotspot optimization (gateway & update suites)

## Why

Lane 4 (`docs/progress/2026-12-02-vitest-hotspots.md`) showed that the top 5 slowest Vitest files
consumed `119.37s` (`24.1%` of the entire 900-file suite), with `scripts/mso-gateway-app-route.test.ts`
alone setting a `37.61s` single-file floor.

## Changes

1. **Test-mode readiness bounds (`scripts/lib/gateway-app-route-reload.sh`, `scripts/lib/gateway-cloudflare-edge.sh`):**
   - Production bounds remain strictly `10..120` seconds.
   - When `NODE_ENV=test`, lower bound relaxes to `1` second and poll interval drops to `0.05s`,
     removing ~18s of forced wall-clock sleeping in negative readiness tests.
2. **POSIX `/bin/sh` fake `cloudflared` stub (`scripts/mso-gateway-test-fixture.ts`, `scripts/mso-gateway-app-route.test.ts`, `scripts/mso-gateway-app-route-recovery.test.ts`):**
   - Replaced `#!/usr/bin/env node` fake `cloudflared` scripts with POSIX `#!/bin/sh` stubs that
     cleanly kill their background `sleep` on `SIGTERM`/`SIGINT` (`~4.5ms` exit latency).
   - Added optional `{ manualCleanup?: boolean }` to `fixture()` so read-only `beforeAll` suites can
     share one gateway cleanly with `afterAll` teardown.
3. **Shared non-mutating fixtures & parallel scope setup:**
   - `scripts/mso-gateway-app-route.test.ts`: shared one `beforeAll` named gateway across the 3
     non-mutating `it.each` route-rejection cases; set `MSO_GATEWAY_PUBLIC_READY_SECONDS=1` on the
     negative timeout test.
   - `scripts/mso-gateway-boundaries.test.ts`: ran the 3 independent scope `start`/`stop` calls in
     parallel (`Promise.all`); set `MSO_GATEWAY_PUBLIC_READY_SECONDS=1` on the mismatched-identity
     negative test.
   - `scripts/mso-gateway-app-route-recovery.test.ts`: shared one `beforeAll` `interruptedSwap()`
     fixture across the 5 non-mutating `it.each` mismatched-receipt tests.
   - `scripts/mso-gateway.test.ts`: set `MSO_GATEWAY_PUBLIC_READY_SECONDS=2` on the DoH test.
4. **Template git repo + file-latch concurrency (`scripts/mso-update.test.ts`):**
   - Built `(repo, remote.git)` once in `beforeAll` and copied per test with `fs.cpSync` instead of
     spawning 120 `git` subprocesses across 10 tests.
   - Replaced `installDelayMs: 700 / 900` sleeps with a deterministic file gate (`releaseInstall()`).

## Measured before vs after (all 5 top hotspot files, 43/43 tests passing)

| File | Before | After | Delta |
|---|---:|---:|---:|
| `scripts/mso-gateway-app-route.test.ts` | 37.61s | 27.22s | -10.39s (-28%) |
| `scripts/mso-gateway-boundaries.test.ts` | 24.88s | 7.67s | -17.21s (-69%) |
| `scripts/mso-gateway-app-route-recovery.test.ts` | 22.53s | 17.02s | -5.51s (-24%) |
| `scripts/mso-gateway.test.ts` | 18.36s | 17.91s | -0.45s (-2%) |
| `scripts/mso-update.test.ts` | 15.99s | 9.27s | -6.72s (-42%) |
| **Top 5 sum** | **119.37s** | **79.10s** | **-40.27s (-33.7%)** |
