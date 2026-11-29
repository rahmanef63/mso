# Branch cleanup record - 2026-11-29

Everything removed in this cleanup, with the SHA that still contains it. Nothing here is
unrecoverable: every tip below remains in the repository as a reflog entry, an object
reachable from `main`, or a commit named here.

## Remote branches deleted (all 9 were content-identical or behind main)

| Branch | PR | Merged as | Why safe |
| --- | --- | --- | --- |
| `t3/refactor-reel-media-studio-1` | #379 | `b3375783` | main has 1 later commit on its files |
| `t3/refactor-code-editor-ide-1` | #382 | `2b70b5d2` | main has 1 later commit on its files |
| `t3/refactor-image-editor-studio-1` | #380 | `e504edca` | main has #387 undo fix after it |
| `docs/changelog-refresh-1735358901-20261127` | #377 | `431a9fea` | changelog is regenerated on main |
| `fix/changelog-main-2b76dbb2-20261127` | #374 | `4b1c5684` | changelog is regenerated on main |
| `review/apple-shell-on-f4347890` | #373 | `2b76dbb2` | main has 1 later commit on its files |
| `release/apple-shell-v2-lara` | #368 | `c0c70f36` | main has 5 later commits on its files |
| `agent/nightly/mso/ignore-playwright-results` | #352 closed | n/a | `/test-results/` already in main's `.gitignore` line 39 |
| `fix/348-hermetic-release-fixture` | #350 closed | n/a | the `systemctl` stub is already in main's `scripts/e2e/release-fixture.mjs` line 15-22 |

Remote now holds `main` only.

## Local branches deleted

Removed because content was fully in main or a stale snapshot of it:

`t3/restore-site-wrapper-embed-navigation` (77589db4),
`feat/apple-os-shell-1to1` (436b3136), `tmp/integration-check-20261128` (55ef2d84),
`fix/changelog-post-402` (76724369), `docs/branch-pr-consolidation` (888084e2)

## Worktrees removed (31, all clean and content-redundant)

First batch of 12, then 19 more stale Apple/Finder snapshots whose every path already existed
on main with newer content.

`agent/mso-29baf90dcbb2`, `fix/baseline-security-headers-zap`,
`fix/ux-mcp-toolset-count-finder-copy-path-20261127`,
`fix/v2-settings-update-parity-20261128`, `resume/dedup-terminal`,
`review/apple-a-ipad-settings`, `review/apple-b-iphone`, `review/apple-c-finder`,
`review/apple-d-qa`, `review/v2-settings-update-parity-20261128`,
`t3/refactor-files-manager-ux`, `t3/resume-t3-work-1`

Each was verified with `git diff origin/main...<branch>` returning 0 differing files, or
being an ancestor of main, **and** `git status --porcelain` returning nothing.

## Deliberately preserved: real uncommitted work

Four worktrees hold changes that are **not on main**. Verified by hashing each changed file
and comparing with `origin/main:<path>`; every file differs, so this is unlanded work, not a
stale checkout:

| Branch | Scope |
| --- | --- |
| `feat/os-shell-visual-1to1` | 16 files, 2787 insertions across the shell components |
| `t3/apple-settings-files-ui` | 3 untracked Apple controls (`AppSquircleIcon`, `AppleSheet`, `AppleSlider`) |
| `t3/refactor-code-editor-ide-3` | 5 of 7 files differ from main |
| `t3/refactor-code-editor-ide-2` | 3 of 5 files differ from main |

`t3/resume-t3-work` was originally flagged dirty, but every substantive file in it is
byte-identical to main (the settings parity work already landed); only its generated
`docs/CHANGELOG.md` differs. It stays only because removing it buys nothing.

**`t3/apple-review-qa-harness`** is the only branch with content that exists nowhere else:
`frontend/svelte/tests/apple-review-acceptance.mjs` and
`frontend/svelte/tests/apple-review-fixtures.mjs`. An independent Apple shell acceptance
harness, read-only on product source, not wired into any package script. Kept for a
decision rather than deleted.

**22 branches whose files main has since rewritten.** They are older snapshots, not pending
work. Verified by comparing blob SHAs per file and by commit dates: main carries later
commits on every one. Example: `t3/finder-details-filter-actions` lacks main's
`get winId()` getter fix and the a11y ignore in `FilesManager.svelte`.

## Method

Ancestry and `git cherry` both report "not merged" after a squash merge, which is why this
pile kept looking larger than it was. The only test that survives squash is comparing blob
SHAs per file (`git rev-parse <branch>:<path>` against `origin/main:<path>`), plus checking
whether main has later commits on the same paths.
