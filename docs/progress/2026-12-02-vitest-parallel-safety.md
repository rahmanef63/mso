# 2026-12-02: Cross-process Vitest parallel safety audit (speed/05)

## Why

Lane 5 investigates whether running multiple Vitest processes simultaneously on the same machine
causes genuine shared-resource collisions (fixed ports, `/tmp` files, locks, sockets, SQLite DBs)
or whether naive 4-shard failures (`HookTimeoutError` / `TestTimeoutError`) were caused by CPU
oversubscription.

## 1. Static audit of shared resources (all test files at HEAD `52435f38`)

Scanned all `*.test.ts` files (excluding `node_modules/`, `frontend/svelte/`, `os-browser/`):

| Resource class | Files matched | Real cross-process collision? | Finding |
|---|---:|---|---|
| Fixed port listen (`.listen(<non-zero>)`) | 0 | No | All server/socket tests bind ephemeral port `0` (`net.createServer().listen(0)`). |
| Fixed `/tmp/...` writes | 0 (38 string literals) | No | All literals are mock expectations, rejected-path assertions, or pure path-math fuzz inputs; every real test directory uses `fs.mkdtemp` / `fs.mkdtempSync`. |
| Lockfiles / `flock` / runtime exclusion | 17 | No | All gateway, update, service-lifecycle, and store-lock tests pass per-test `mkdtemp` paths via `HOME`, `MSO_GATEWAY_STATE_DIR`, `MSO_UPDATE_STATE_DIR`, and `MSO_RUNTIME_EXCLUSION_DIR`. |
| SQLite / DB paths | 3 | No | Filename/boundary tests only; no shared DB file on disk. |
| Real `os.homedir()/.mso` | 3 | No | `lib/host/mkdir-path.test.ts` asserts rejection; `lib/mcp/ui-observability.test.ts` creates a unique `mkdtemp` sibling under `$HOME` and removes it in `afterAll`. |
| `fsModuleCachePath` (`vitest.config.mts:27`) | Shared across same-checkout processes | No failure observed | Safe under 2, 4, and 8 concurrent Vitest processes on the same checkout. |

## 2. Discriminating experiments (8-core host, warm cache, Forge sandbox ready)

### Experiment A: Direct collision stress test (2 identical processes on the same 39 high-risk files)

Ran two identical Vitest processes simultaneously (`VITEST_MAX_WORKERS=4` each = 8 total workers)
over all **39** lock/gateway/update/socket/concurrency test files (`scripts/mso-gateway*.test.ts`,
`scripts/mso-update*.test.ts`, `scripts/mso-service-update.test.ts`, `scripts/mso-heartbeat.test.ts`,
`scripts/install-runtime-lifecycle.test.ts`, `bin/mso-service-lifecycle.test.ts`,
`bin/mso-update-offline.test.ts`, `lib/security-store-lock.test.ts`, `lib/security-store-path.test.ts`,
`lib/tenancy/persistence-concurrency.test.ts`, `lib/tenancy/persistence-fault.test.ts`,
`lib/auth/device-store.test.ts`, `lib/workflow/schedule-runtime.test.ts`,
`lib/managed-apps/appdeck-preflight.test.ts`, `lib/managed-apps/orca-runtime-binding.test.ts`,
`lib/managed-apps/orca-runtime-readiness.test.ts`):

- Process 1 (`ident-1`): **39/39 files, 207/207 tests PASSED** (`53.90s`, exit `0`).
- Process 2 (`ident-2`): **39/39 files, 207/207 tests PASSED** (`53.76s`, exit `0`).
- Wall clock: `54s`. **Zero collisions, zero `EADDRINUSE`, zero lock or temp-dir races.**

### Experiment B: Oversubscribed vs worker-bounded 4-process sharding (all 900 files)

| Run | Shards x Workers | Total Workers | Peak Load (1m) | Wall | Failures | Failure type |
|---|---:|---:|---:|---:|---:|---|
| Oversubscribed 4-shard (`--shard=$i/4`) | 4 x 8 | 32 (4x cores) | 29.73 | 86s | **2** | `TestTimeoutError` only (`scripts/mso-gateway.test.ts` inline 15s timeout; `scripts/mso-gateway-boundaries.test.ts` inline 20s timeout) |
| Bounded 4-shard LPT (Lane 3) | 4 x 2 | 8 (1x cores) | 10.83 | 114.76s | **0 / 900 files** | None (`EXIT=0` on all 4 shards) |
| Bounded 8-shard LPT (Lane 3) | 8 x 1 | 8 (1x cores) | 13.04 | 108.44s | **0 / 900 files** | None (`EXIT=0` on all 8 shards) |

## Verdict

- **Colliding test files found:** **0**. No test source files were modified.
- **Root cause of earlier 4-shard failures:** **CPU oversubscription**, not shared-resource
  collision. Running 4 processes at default `maxWorkers=8` spawns 32 workers on an 8-core (or
  16-core contended) host, tripping inline `15_000ms` / `20_000ms` timeouts in subprocess-heavy
  `mso-gateway*.test.ts` tests.
- **Operational takeaway:** The suite is safe to run across concurrent processes (such as separate
  CI shard runners or parallel local runs) as long as aggregate workers do not oversubscribe host
  CPUs (`VITEST_MAX_WORKERS=floor(cores / concurrent_runs)`).
