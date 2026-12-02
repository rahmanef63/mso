# 2026-12-02: CI parallelism and wall-clock audit (speed/06)

## Why

Lane 6 of the test-speed audit measures real GitHub Actions wall-clock timings for
`.github/workflows/ci.yml` against the local baseline (`npx vitest run --reporter=dot`,
900 files / 5,851 tests / 112.8s) to identify where CI actually spends time and what
workflow changes are supported by data. No workflow file was changed in this pass.

## Measured CI timings (20 recent `ci.yml` runs, HEAD `52435f38`)

Data collected from `gh run list --workflow=ci.yml --limit=25` and
`gh api repos/rahmanef63/mso/actions/runs/<id>/jobs` plus the full job log for the
latest green `Verify` run (`46735712900`, job `142958877094`, SHA `52435f38`).

### Job-level wall clock and queue time

| Metric | Sample | Min | Median | p90 | Max |
|---|---:|---:|---:|---:|---:|
| Total successful run wall (`createdAt` to last job end) | 8 | 17.0s | 388.0s | 634.0s | 639.0s |
| `Verify` (`ubuntu-latest`) duration (success) | 11 | 270.0s | 375.0s | 404.0s | 408.0s |
| `Verify` queue time | 17 | 1.0s | 2.0s | 3.0s | 4.0s |
| `Native host (macos-latest)` queue time | 16 | 1.0s | 3.0s | 305.0s | 605.0s |
| `Native host (macos-latest)` run time (success) | 12 | 17.0s | 31.0s | 34.0s | 40.0s |
| `Native host (windows-latest)` queue time | 19 | 2.0s | 3.0s | 4.0s | 19.0s |
| `Native host (windows-latest)` run time (success) | 19 | 43.0s | 57.0s | 61.0s | 67.0s |

Critical path winners across the 8 successful full runs: `Verify` in 4 runs,
`Native host (macos-latest)` in 3 runs (due to macOS runner queue spikes of 305s to 605s),
and scheduled/other in 1 run.

### `Verify` step breakdown (11 green runs, serial execution on one `ubuntu-latest` runner)

| Step | Median | Min | p90 | Max | Share of 375s med |
|---|---:|---:|---:|---:|---:|
| `Tests and coverage` (`bun run coverage`) | 184.0s | 130.0s | 196.0s | 199.0s | 49.1% |
| `Svelte 5 browser journeys` (`bun run svelte:e2e`) | 44.0s | 34.0s | 46.0s | 46.0s | 11.7% |
| `Check and build isolated Svelte entry` | 43.0s | 25.0s | 47.0s | 47.0s | 11.5% |
| `Svelte OS shell matrix` (`bun run svelte:shells`) | 26.0s | 20.0s | 26.0s | 27.0s | 6.9% |
| `Install browser` (`playwright install --with-deps chromium`) | 18.0s | 13.0s | 23.0s | 23.0s | 4.8% |
| `Typecheck` (`bun run typecheck`) | 16.0s | 11.0s | 18.0s | 19.0s | 4.3% |
| `Lint` (`bun run lint`) | 13.0s | 9.0s | 14.0s | 14.0s | 3.5% |
| `Production build` (`bun run build`) | 9.0s | 6.0s | 10.0s | 10.0s | 2.4% |
| `Provision local Forge sandbox` | 7.0s | 6.0s | 8.0s | 11.0s | 1.9% |
| `Install dependencies` (`bun install --frozen-lockfile`) | 6.0s | 5.0s | 8.0s | 8.0s | 1.6% |
| `Repository checks` (`bun run check`) | 3.0s | 2.0s | 3.0s | 3.0s | 0.8% |
| `Checkout` + `Setup bun` + `Setup Node` + audits | ~7.0s | - | - | - | 1.9% |

## Answers to the four audit questions

1. **How long is `Verify` vs 112.8s local, and why?**
   - `Verify` total median is **375.0s** (3.32x the local test-only baseline) because it runs 19
     serial steps including Svelte checks/build (43s), browser install (18s), browser E2E (44s),
     shell matrix (26s), typecheck (16s), lint (13s), and production build (9s).
   - Comparing test execution alone: CI `Tests and coverage` median is **184.0s** (latest green
     run `46735712900`: `900 passed (900)`, `Duration 187.28s (tests 73%, import 16%, transform 5%,
     worker 4%, setup 2%)`, `at least ~36.93s faster with isolate: false`) vs 112.8s local (**1.63x**).
   - Three causes visible from config and logs:
     1. CI runs `bun run coverage` (`vitest run --coverage` with `v8`), whereas the 112.8s local
        baseline runs `npx vitest run --reporter=dot` without coverage instrumentation.
     2. Standard GitHub-hosted `ubuntu-latest` provides 4 vCPUs (`maxWorkers = min(8, 4) = 4`),
        half the 8-worker cap used on the 8-to-16-core local hosts.
     3. Every CI runner starts with a cold `node_modules/.vitest-cache` directory.

2. **Is CI already parallel across jobs, and what can be split?**
   - Only 3 jobs run in parallel on push/PR: `Verify`, `Native host (macos-latest)`, and
     `Native host (windows-latest)`.
   - Inside `Verify`, all test, static-check, build, and Playwright steps run sequentially in one
     job. There is no test sharding and no separation between unit coverage, static/build checks,
     and Playwright browser checks.

3. **`bun install` in CI vs local:**
   - CI `Install dependencies`: median **6.0s** (min 5.0s, max 8.0s; run `46735712900` logged
     `170 packages installed [6.07s]` plus `60 packages installed [120.00ms]` for `frontend/svelte`).
   - Local clean worktree (`bun install --frozen-lockfile`, 170 packages): **3.86s** on this host.
   - Conclusion: `bun install` is 1.6% of `Verify` and is not a bottleneck; caching `node_modules`
     for install speed alone is not worth the cache-key complexity.

4. **Workflow changes backed by these numbers and their risks:**
   - **Proposal A (lowest risk, biggest immediate win): split `Verify` into 3 parallel Ubuntu jobs**
     with a tiny `Verify` aggregator job (`needs: [verify-unit, verify-static, verify-browser]`)
     to preserve required branch-protection check names:
     - `verify-unit`: checkout + setup + install + Forge sandbox + `bun run coverage` (~202s wall).
     - `verify-static`: checkout + setup + install + Svelte check/build/audit + `typecheck` +
       `lint` + `check` + `audit:strict` + `audit-native-tool` + `build` (~105s wall).
     - `verify-browser`: checkout + setup + install + `svelte:install` + `svelte:build` +
       `playwright install --with-deps chromium` + `svelte:e2e` + `svelte:shells` (~135s wall;
       drops ~15s if Playwright browser binaries are cached).
     - **Expected `Verify` wall clock:** **375s -> ~202s (-173s, ~46%)** with zero change to
       coverage collection or thresholds.
     - **Risk:** ~22s extra aggregate runner-minutes for repeated checkout/setup/install; must keep
       a `Verify` summary job (or update branch protection rules) so required checks stay intact.
   - **Proposal B (optional follow-up): shard `verify-unit` 2-way (`--shard=1/2`, `--shard=2/2`)**
     once coverage merging is wired:
     - **Expected `verify-unit` wall clock:** ~202s -> ~115-130s, making `verify-browser` (~135s)
       the new `Verify` ceiling (**375s -> ~135s, -64%**).
     - **Risk:** Vitest global coverage thresholds (`statements: 42, branches: 39, functions: 32,
       lines: 43`) cannot be checked per shard; shards must upload raw coverage JSON artifacts and
       run a short merge-and-threshold job.
   - **Proposal C (critical-path tail fix): path-gate `Native host` on non-native PRs** (keep
     always-on for `main` pushes and any PR touching `rust-shell/**`, `scripts/install-native.mjs`,
     `scripts/native-host-smoke.mjs`, or `.github/workflows/ci.yml`):
     - Eliminates the **305s-605s `macos-latest` queue spikes** observed on p90/max runs when PRs
       only touch TypeScript, Svelte, or docs.
     - **Risk:** must use a required-check-compatible skip pattern (a lightweight job that reports
       success when skipped) if `Native host (macos-latest)` is listed in branch protection.
