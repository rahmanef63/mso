# 2026-12-02: PRD high findings closed by measuring, not rewording

## Why

A second audit of `PRD.md` rejected it (0 blocking, 5 HIGH, 3 MEDIUM). All five HIGH findings were
numeric or scope claims that had never been run against the tree. Each was re-measured at
`52435f38` before editing, and every one needed a real change, because the numbers held but the
sentence built on them did not.

## Measured claims and what changed

| Claim | Command / evidence | Result | Change |
|---|---|---|---|
| 89 `app/api/v1` routes are "the single web authority surface" | `find app/api/v1 -name route.ts \| wc -l`, `find app -name route.ts \| wc -l` | 89 and 128, both correct | Kept the counts, dropped "single authority surface". The 89 are the versioned web API; the 128-route tree also holds `/mcp`, `/a2a/v1`, `.well-known` and `app/api/*` |
| "Every one of those handlers delegates into `lib/host` or `lib/mcp`" | per-route import walk over route + colocated handler + local route fragments | 112 of 128 reach `lib/host`/`lib/mcp` transitively (86 of 89 in `v1`); 16 do not | Claim rewritten to 112/128 with the 16 named. Also recorded that no `app/` file imports `node:child_process`, and the single `node:fs` user (`app/api/changelog/handler.ts`) is `requireSession`-gated |
| "107 files" in `lib/workflow` implies 107 suites | `ls lib/workflow/*.ts \| wc -l`, `ls lib/workflow/*.test.ts \| wc -l` | 107 total, 45 test suites, 62 non-test sources | Stated as file count, not suite count, and pointed the scheduling claim at `schedule.test.ts` (7 tests) and `schedule-runtime.test.ts` (6 tests) |
| `pr:security` lane list | `bash scripts/pr-preflight.sh --security` | exit 0; Semgrep 3325 tracked files / 563 rules, ShellCheck clean | Kept "two lanes only", added the measured run, the CI-only lane list (Bun audit, OSV, Trivy, Gitleaks, ZAP, Codex Security, CodeQL, Scorecard, Dependency Review), and the `safe.directory` git warning Semgrep printed |
| "20 viewport checks" | `bun run svelte:shells` | exit 0, `checkedViewports: 20`, 0 overflow, 0 console; all five shells passed; WebKit `blocked` | Kept 20, but said what it counts: 9 widths × 2 schemes plus the 320px 200% recheck, on chromium only. Per-shell pass is a separate section, not multiplied by 20 |
| O2 status "Working" | same walk | 112/128 | Status changed to **Partial** and the "one policy-enforced surface" wording removed from the status cell |
| O4 status "Working" | same run | chromium passed, WebKit absent | Status changed to **Working on Chromium; WebKit and Rust host unproven** |
| Generated catalog "127 model + 2 app-only" | `node scripts/gen-mcp-catalog.mjs --check` | `full 129/127; ChatGPT 129/127` | Kept, restated as 129 transport / 127 model-callable / 2 app-only bridges |
| Evidence pinned at `e1937016` | `git rev-parse --short HEAD` | `52435f38` | Repinned |

## Verification

```sh
node scripts/check-docs.mjs          # exit 0, 209 markdown files
node scripts/check-architecture.mjs  # exit 0, all ratchets at their maxima
node scripts/check-features.mjs      # exit 0
node scripts/check-contrast.mjs      # exit 0, 0 failures both modes
node scripts/gen-mcp-catalog.mjs --check  # exit 0
node scripts/gen-changelog.mjs --check    # exit 0 (defers on a PR branch by design)
bun run svelte:shells                # exit 0, 20 viewports, 0 overflow, 0 console
bun run pr:security                  # exit 0
```

## Remaining

`bun run svelte:e2e` was not rerun in this pass, so its "exits 0" line stays a documented command
rather than a fresh local result. WebKit and the Rust host remain `blocked`/`skipped`.
