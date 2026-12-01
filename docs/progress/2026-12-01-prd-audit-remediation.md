# 2026-12-01: PRD landed, then audited back to the code

## What was wrong

#432 added `PRD.md` at the repository root. An independent audit rejected it with five HIGH and
three MEDIUM findings. Every one was checked against the tree before changing anything, and all
eight reproduced. The most serious was not in the prose:

**`main` was red for ten consecutive commits** (`8f75e7a8` through `e1937016`). `Verify` failed on
every one of them at the same step:

```
docs/CHANGELOG.md is stale — commit changes first, then run: node scripts/gen-changelog.mjs
error: script "check" exited with code 1
```

The cause is the deferral in `scripts/gen-changelog.mjs`. `--check` returned success on any
`pull_request` event, so a PR passed with a changelog that did not describe it. `bun run ship`
regenerates the file, but a squash merge through the GitHub UI never runs `ship`. The regenerated
file therefore never landed, and the next `main` commit inherited a stale changelog. A
`changelog-autoregen.yml` workflow once papered over this (`388199a1`), but it needed
`contents: write` and was removed by the Scorecard write-permission cleanup (`fa98d5c4`).

## Change

- `scripts/gen-changelog.mjs` no longer defers whenever `GITHUB_EVENT_NAME` is set. A local run on
  a non-`main` branch still defers when the file matches `origin/main`, so ordinary development is
  not blocked; CI always checks. The PR-suffix normalization that already existed is what makes a
  branch-generated row survive the squash that appends `(#NNN)`.
- `scripts/changelog-gate.test.ts` gains a regression test that builds a fixture with a real
  `refs/remotes/origin/main`, a task branch and a stale changelog. It fails on the old code
  (`expected +0 to be 1`) and passes on the fix, so the test pins the defect rather than the shape
  of the current file.
- `CLAUDE.md` and `docs/DEVELOPMENT.md` described the old deferral and now describe the real rule.
- `docs/CHANGELOG.md` regenerated. It had drifted since `2026-11-29` and was missing every commit
  from `#421` through `#432`.

## PRD corrections

| Claim | Was | Now |
|---|---|---|
| Route count | 89 `app/api/v1` routes called "the single web authority surface" | 128 `app/**/route.ts` handlers (89 under `app/api/v1`); the boundary that is actually pinned is delegation into `lib/host`/`lib/mcp` via `check-architecture.mjs`, not a route count |
| Workflow tests | "107 files in `lib/workflow/`" implied 107 suites | 107 `*.ts` sources with 45 colocated `*.test.ts` suites |
| `pr:security` lanes | listed Semgrep, ShellCheck, Trivy, Gitleaks, OSV, ZAP | Semgrep and ShellCheck run locally; the rest are CI-only, so a local pass never implies them |
| Overflow sweep | "20 viewport checks, zero console errors" | the sweep asserted overflow only; console collectors are now attached there too, so the claim is true |

`PRD.md` is also now inside `scripts/check-docs.mjs`'s link walk (it was outside every doc gate,
196 → 197 markdown files), and `docs/README.md` no longer places it above the gated reference docs.

## Verification

```sh
node scripts/check-docs.mjs                      # exit 0, 197 markdown files
GITHUB_EVENT_NAME=pull_request node scripts/gen-changelog.mjs --check   # exit 0
npx vitest run scripts/changelog-gate.test.ts    # 7 passed
bun run svelte:shells                            # exit 0, 20 viewports, 0 overflow, 0 console errors
```

The old code fails the new regression test: `expected +0 to be 1`, which is the ten-red-commits
defect reproduced in one assertion.

## Remaining

`main` stays red until this lands, because the staleness is in the tree, not in the check. The
first green `Verify` after merge is the proof. WebKit and the Rust host remain `blocked`/`skipped`
in the shell matrix, as recorded in `PRD.md`.
