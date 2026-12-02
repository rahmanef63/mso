# 2026-12-02: Duration-balanced Vitest sharding benchmark (speed/03)

## Why

Lane 3 tests whether duration-balanced greedy bin packing (LPT, Longest Processing Time first)
with per-shard worker budgets and raised shard-mode timeouts beats a single-process Vitest run
on one machine.

Per the lane brief, if local multi-process sharding does not beat the single-process baseline,
report the measurements honestly and do not commit an unneeded sharding script.

## Method

- **Host:** 8 CPU cores at HEAD `52435f38`, warm `node_modules/.vitest-cache`, Forge sandbox
  provisioned (`scripts/provision-forge-sandbox.sh`), sequential runs with zero competing lanes.
- **Duration manifest:** per-file durations (`endTime - startTime`, sum `495.49s` across 900 files)
  from the Lane 4 `--reporter=json` profile.
- **Bin packing (LPT):** sorted descending by duration and assigned greedily to the lightest bin:
  - 2 shards: `450` / `450` files, estimated `247.7s` / `247.7s` (`0.0s` skew).
  - 4 shards: `224..226` files, estimated `123.9s` per shard (`0.0s` skew).
  - 8 shards: `108..114` files, estimated `61.9s` per shard (`0.0s` skew).
- **Worker & timeout settings in shard mode:** total workers held constant at `8` (matching the
  single-process `maxWorkers=8` cap) via `VITEST_MAX_WORKERS=4` (2 shards), `2` (4 shards), and
  `1` (8 shards), with `--hookTimeout=30000 --testTimeout=45000` passed only to shard invocations
  (default `vitest.config.mts` untouched).

## Measured results

| Configuration | Shards x Workers | Total Workers | Wall Clock | Longest Shard | Failed Tests | Delta vs 1-proc |
|---|---:|---:|---:|---:|---:|---:|
| 1-proc warm baseline (`--reporter=dot`) | 1 x 8 | 8 | **95.23s** | 94.73s | 0 / 5,851 | baseline |
| 2 shards LPT | 2 x 4 | 8 | 115.45s | 114.96s | 0 | +20.22s (+21.2%) |
| 4 shards LPT | 4 x 2 | 8 | 114.76s | 114.14s | 0 | +19.53s (+20.5%) |
| 8 shards LPT | 8 x 1 | 8 | 108.44s | 107.83s | 0 | +13.21s (+13.9%) |

Note: passing file paths as positional Vitest CLI filters caused 2-3 substring duplicate matches
(`902` files in 2/4 shards, `903` in 8 shards), adding `<0.2s` and not affecting the outcome.

## Verdict

1. **Zero failures across all shard counts (2, 4, and 8)** once total workers were capped to host
   cores (`8` total) and shard timeouts were raised. The earlier naive 4-shard `HookTimeoutError`
   failures were caused by worker oversubscription, not duration imbalance.
2. **Local multi-process sharding is strictly slower (+13.9% to +21.2%) than a single Vitest
   process** on the same machine, even with 0.0s estimated bin-packing skew. Multiple Vitest
   coordinators duplicate startup/module-graph overhead and lose dynamic cross-core work stealing
   (leaving 4.3s to 12.3s straggler tails between shards).
3. **No sharding script was committed** for local runs, per the lane brief. Sharding is only a win
   when distributed across **separate CI runners** where each shard gets dedicated CPU cores
   (see `docs/progress/2026-12-02-ci-parallel-audit.md`).
