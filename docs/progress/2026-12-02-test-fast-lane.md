# Opt-in fast test lane (`test:fast`)

**Date:** 2026-12-02
**Branch:** `t3/opt-in-pure-test-fast-lane`
**Scope:** additive tooling only. No gate, config or test file changed.

## Problem

`vitest` reports that `isolate: false` would save ~23 s on the full suite. Turning it on
globally is unsafe: 337 test files use `vi.mock`, 302 write `process.env`, and a handful
carry module-level mutable state. A shared worker would leak all of that between files.

## What was built

- [`scripts/test-fast.mjs`](../../scripts/test-fast.mjs) classifies every file in vitest's
  `include` set, then runs only the pure ones with `--isolate=false`.
- `test:fast` and `test:fast:list` entries in `package.json`.
- [`scripts/test-fast.test.ts`](../../scripts/test-fast.test.ts) pins the four impurity
  classes that the first draft missed.

Purity is transitive: the scan follows local imports (`./x`, `@/...`) through the whole
module graph, not just the test file. That matters. Two real leaks hid inside imported
modules, not in the test files:

| Test file                                  | Impurity lives in                                                            | Class                |
| ------------------------------------------ | ---------------------------------------------------------------------------- | -------------------- |
| `scripts/mso-agent-help.test.ts`           | `scripts/mso-agent-keybinds.mjs` (`let cachedState`)                         | `module-mutable-let` |
| `scripts/bench-memory-calibration.test.ts` | `scripts/bench-memory-calibration.mjs` (`process.env.OS_AGENT_MEMORY_DIR =`) | `process.env-write`  |

Impurity classes detected: `vi.mock`/`doMock`/`hoisted`, `vi.stubEnv`, fake timers,
`process.env` write/delete, `process.chdir`, `globalThis` writes, `createServer`/`net.connect`,
outbound `http(s).request`, `new WebSocket`, `.listen(<port>)`, subprocess spawn, and a
module-level `let`/container `const` that is reassigned or mutated after declaration.

## Classification result: 900 included files

161 PURE, 739 not. Reasons overlap, so counts sum past 739:

| Reason                 | Files |
| ---------------------- | ----- |
| `module-mutable-let`   | 496   |
| `module-mutable-const` | 438   |
| `subprocess`           | 416   |
| `vi.mock`              | 346   |
| `process.env-write`    | 174   |
| `vi.stubEnv`           | 149   |
| `process.env-delete`   | 128   |
| `network`              | 62    |
| `fake-timers`          | 13    |
| `port-listen`          | 10    |
| `global-write`         | 8     |

Pure set by directory: `scripts/` 51, `lib/infra` 21, `lib/host` 15, `lib/managed-apps` 10,
`lib/workflow` 6, `lib/mcp` 6, `lib/agent` 6, `lib/security` 5, `lib/channels` 4,
`lib/auth` 4, rest spread over `app/` and other `lib/` domains. Full list:
`node scripts/test-fast.mjs --list`.

## Measurements

Host: 16 cores, Node 26.7.0, vitest 5.1.1. All timings are `date +%s%3N` wall clock around
the command, `VITEST_MAX_WORKERS=2` (AGENTS.md bounds concurrency on a shared host).

Same 161 files, three alternating A/B runs at load average 3.6-3.9:

| Run        | isolated     | `isolate=false` |
| ---------- | ------------ | --------------- |
| 1          | 8,818 ms     | 1,737 ms        |
| 2          | 8,926 ms     | 1,753 ms        |
| 3          | 8,887 ms     | 2,136 ms        |
| **median** | **8,887 ms** | **1,753 ms**    |

**5.1x faster, 7,134 ms saved.** All 161 files pass in both arms:
1,099 tests, 0 failures.

`bun run test:fast` end to end (includes 0.5-0.6 s classification + `vitest list`), measured
at load average 3.6-4.0:

| Run | wall clock |
| --- | ---------- |
| 1   | 2,234 ms   |
| 2   | 2,322 ms   |
| 3   | 2,253 ms   |

Classification alone: 547-644 ms for all 900 files, memoized per module.

The lane is host-load sensitive, like the full suite: re-running the same three commands as
load average climbed 7.3 → 12.2 → 16.6 gave 32,692 / 37,160 / 42,518 ms. vitest's own
reported duration stayed at 15.0 s in all three, so the added wall clock is worker startup
queueing, not test time. Compare A/B runs only at similar load.

## A failed experiment worth recording

First full run at host load average 31 (16 cores) produced 18 `TestTimeoutError` failures in
8 files, all subprocess-heavy (`scripts/mso-gateway*.test.ts`, `lib/onboard-contract.test.ts`).
Those same 8 files passed in isolation on the same code. Cause was host contention, not
shared-worker contamination.

Two responses, both kept:

1. Re-measured every arm with `VITEST_MAX_WORKERS=2`; the 18 failures vanished.
2. Added `subprocess` to the impurity rules anyway. A spawned `bin/mso` inherits the
   filesystem, may bind ports and take locks, so such a file has no business in a shared
   worker regardless of current timing. This dropped the pure set from 217 to 161 files.

## Not changed

- The blocking gate is untouched. `bun run test`, `bun run coverage`, `bun run pr:local`
  and `scripts/gates.sh` still use default isolation.
- No vitest config file was modified; `--isolate=false` is passed only by `test:fast`.
- `node scripts/check-architecture.mjs` passes: `filesOver220 47 / max 47`. The new script
  is 216 physical lines, under the 220 ratchet.

## Ceiling

The classifier is static and heuristic. It reads files, not runtime behaviour: a module that
mutates shared state through a function call the regex cannot see would pass. The safe
follow-up is to run `test:fast` a few hundred times in CI and treat any flake as a
classification bug, which is why the self-check test pins the four known leak shapes.

`test:fast` is not a substitute for the full suite. It covers 161 of 900 files and 1,099 of
5,851 tests (18.8%).
