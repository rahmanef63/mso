# Vitest spawn cost: measurement report

Date: 2026-12-02. Worktree `t3-c4e0221a-745588758d466977`, branch `t3/measure-vitest-spawn-cost`.
Host: 16 logical cores, Node 26.7.0, Vitest 5.1.1, 15 GiB RAM. Load average moved between
0.3 and 28 during the session because this host runs other agents; every number below is
labelled with the load it was taken under.

Measured basis given for comparison: 900 files / 5851 tests / 112.8 s / 900 workers at
~207 ms each. This worktree resolves 899 files before the regression test added below
(900 after), and the same suite finishes in **49.12 s** at load 0.92.

## What was measured

Suite size: 899 test files, 5840 tests (900 / 5842 after the new guard).

### 1. `vitest.setup.ts` cost per file

File is 1543 bytes / 42 lines: five `realpathSync` calls on protected roots plus a
`realpathSync(os.tmpdir())`, then a no-op branch unless TMPDIR is inside a protected root.

Temporary `performance.now()` marks were added around the import block and at the end, then
20 files were run:

- 0.22 ms, 0.24 ms, 0.30 ms, 0.22 ms, 2.13 ms, 0.23 ms, 0.73 ms, 0.47 ms, 6.46 ms, 0.32 ms,
  0.35 ms, 0.31 ms, 0.23 ms, 0.33 ms, 0.93 ms, 0.34 ms, 0.42 ms, 0.25 ms, 2.77 ms, 0.43 ms
- **median 0.35 ms, max 6.46 ms per file.** Total across 900 files: **~0.32 s.**
- Vitest's own reporter attributes 20.1 s cumulative to `setupDuration` over the full run
  (1.6% of tracked time), but that is the setup *phase* inside the worker (harness,
  mocks, env), not this file. This file is not the cost.

**Conclusion: setup file is not worth optimising.** Removing it entirely would save ~0.32 s.

### 2. Import cost per file

Full run with `experimental.importDurations` enabled and a reporter dumping
`ModuleDiagnostic.importDurations` per module.

- Cumulative import time over all files: **151.9 s** (Vitest reports `import 11%` of
  tracked time). Per-file: min 12 ms, p25 42 ms, **median 70 ms**, p75 137 ms, p90 388 ms,
  max 7558 ms.
- Sum of per-file import totals (non-externalized module `selfTime`): **96.9 s**,
  avg **108 ms/file**.

Most expensive modules by summed self time across files:

| module | total | files | max/file |
|---|---|---|---|
| `@anthropic-ai/sdk/index.mjs` | 12679 ms | 69 | 834 ms |
| `typescript/lib/typescript.js` | 4780 ms | 9 | 1421 ms |
| `vitest/dist/index.js` | 4580 ms | 836 | 465 ms |
| `node:http` | 3950 ms | 125 | 229 ms |
| `lib/http/next-server-shim.ts` | 3710 ms | 98 | 101 ms |
| `node:crypto` | 2351 ms | 306 | 426 ms |
| `yaml/dist/index.js` | 2073 ms | 45 | 226 ms |
| `vitest.setup.ts` | 1997 ms | 828 | 67 ms |

Most expensive files by import total:

| file | import total | modules |
|---|---|---|
| `lib/mcp/tools-learning.test.ts` | 6.39 s | 50 |
| `lib/managed-apps/job-child.test.ts` | 3.04 s | 50 |
| `lib/host/fs-enumeration.test.ts` | 2.64 s | 18 |
| `lib/tenancy/persistence-concurrency.test.ts` | 1.91 s | 22 |
| `lib/mcp/collision-e2e.test.ts` | 1.68 s | 50 |

443 of 899 files are import-bound (their import total exceeds their test duration),
totalling 37.4 s of excess.

### 3. `fsModuleCachePath`

`vitest.config.mts` sets `fsModuleCachePath` to `node_modules/.vitest-cache/<worktree-basename>`.
Answer to the question asked: **it is shared by all workers inside one run** (it is a
directory on disk that every forked worker reads, keyed by content hash plus a per-process
environment hash), but it is **not shared across runs of different worktrees** because the
path includes `path.basename(root)`. Each worktree therefore pays its own cold cache.

Measured effect of that cache:

- Cold (after `--clearCache`): **345.06 s**, 423 ms startup each, 4.5 MB -> 4058 cache files.
- Warm: **51.67 s / 59.00 s**, 92-103 ms startup each.

The cache is doing its job; the remaining per-worker startup (93-107 ms) is process spawn
plus worker bundle load plus environment setup, not transform.

### 4. `maxWorkers` 4 vs 8

Interleaved, same host window:

| label | wall | spawn/file | load before -> after |
|---|---|---|---|
| w8-a | 84.57 s | 144 ms | 6.02 -> 16.21 |
| w8-b | 59.41 s | 110 ms | 11.52 -> 12.06 |
| w8 warm-clean | 51.67 s | 92 ms | 13.72 -> 11.89 |
| w8 warm-clean2 | 59.00 s | 103 ms | 6.52 -> 8.86 |
| w4-a | 119.94 s | 104 ms | 16.21 -> 11.52 |
| w4-b | 120.41 s | 108 ms | 12.06 -> 15.04 |
| w4-clean | 94.27 s | 89 ms | 11.89 -> 6.52 |
| w12-a | 63.26 s | 166 ms | 15.04 -> 22.93 |
| w12-b | 64.37 s | 168 ms | 22.93 -> 24.88 |

**maxWorkers 4 is strictly worse** (94-120 s vs 52-60 s at 8). Spawn cost per worker does
drop slightly (104 -> 89 ms) but throughput loss dominates. 12 is not better than 8 and
raises per-spawn cost (166 ms) through contention. Current default of
`min(8, availableParallelism)` is correct; no change.

### Pool / isolation variants

- `isolate: false`: **396.22 s** and **227 failing tests** across 73 files. Files share a
  module registry, so `vi.mock` from one file leaks into the next (340 of 899 files use
  `vi.mock`). Not viable without per-file module-graph cleanup that Vitest does not provide.
- `--pool=threads`: not re-tested here; the given basis already reports 162 s, worse than
  the 52-60 s fork default on this host.

## Change that was proven and kept

`@anthropic-ai/sdk` is a 27 MB package. Vitest externalizes it, so each isolated worker that
reaches it through a static import evaluates the whole graph itself. Two runtime modules
imported it statically, and 69 test files transitively reach one of them.

Fix: keep only the type import, load the SDK dynamically at the call site
(`lib/ai/selected-model-stream.ts`, `app/api/models/test/handler.ts`). `vi.mock` still
intercepts the dynamic import, so `app/api/assistant/route.test.ts` keeps working.

Deterministic measurement, 69 SDK-reachable files, `maxWorkers: 1` so there is no packing
noise, three runs each:

| variant | importTotal | SDK-only | collect |
|---|---|---|---|
| lazy | 5.99 s / 6.13 s / 7.02 s | **0.00 s** | 9.12-10.49 s |
| eager | 9.38 s / 9.49 s / 9.43 s | **3.37-3.41 s** | 12.67-12.80 s |

Full-suite interleaved A/B on a quiet host (load 0.8-10.9):

| round | lazy | eager |
|---|---|---|
| 1 | 52.24 s | 57.16 s |
| 1 | 51.84 s | 57.58 s |
| 2 | 51.72 s | 54.64 s |
| 2 | 54.63 s | 54.30 s |

Round 1 is non-overlapping and worth **~5.3 s (9.2%)**; round 2 was taken at load 8.8-9.7
where the suite becomes pack-bound and the difference washes out. The deterministic
single-worker numbers are the reliable claim: **3.4 s of module evaluation removed from the
69 affected files**, and the per-file SDK cost goes to zero.

Guard added: `lib/ai/anthropic-sdk-lazy-import.test.ts` fails if either module regains a
static runtime import of the SDK. Verified to pass on the fix and fail on the original code.

Final full suite with the change: **900 files / 5842 tests / 0 failed / 49.12 s** at load
0.92, and 51.72 s / 54.63 s in the A/B rounds.

## What was proven not to help (no change made)

- `vitest.setup.ts`: 0.35 ms median, ~0.32 s of 49 s. Nothing to win.
- `maxWorkers: 4`: 94-120 s vs 52-60 s. Strictly worse.
- `maxWorkers: 12`: 63-64 s, and spawn cost rises to 166 ms. Worse than 8.
- `isolate: false`: 396 s with 227 failures. Not viable while 340 files use `vi.mock`.
- `fsModuleCachePath`: already shared per run and per worktree, and the cold/warm gap
  (345 s vs 52 s) shows it is already the dominant saving. Nothing to change.

The remaining per-file spawn cost is real but it is process creation plus worker bundle
evaluation, not anything this config controls; the only lever that would remove it is
worker reuse, which `isolate: false` cannot do safely here.
