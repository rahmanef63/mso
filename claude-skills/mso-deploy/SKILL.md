---
name: mso-deploy
description: "Ship MSO safely using its verified release path: preflight, out-of-tree verification, commit and push gates, build then restart, health and chunk checks, and visual proof."
metadata:
  mso:
    risk: high
    policy: verify-ship-prove
---

# /mso-deploy — production release recipe

Call `workflow_start` with the complete change and deployment intent, then carry its exact `workflow_id` on every operational call. Confirm the resolved project is the production MSO checkout and inspect `CLAUDE.md` plus the top of `docs/PROGRESS.md` before shipping.

## Required order

1. Run the smallest targeted tests, then `bun run svelte:check`, `bun run check:features`, and
   `bun run verify` (which includes the documentation/skill checks and path-gated Svelte
   verification).
2. Review `git diff --check` and the final diff/stat, and write your progress note as a
   standalone `docs/progress/YYYY-MM-DD-<slug>.md` file. Do not edit `docs/CHANGELOG.md` or
   prepend to `docs/PROGRESS.md` on a PR branch.
3. Run `bun run ship "<conventional commit>"`. Its pre-push gate performs the authoritative
   out-of-tree Svelte build for the committed SHA; do not run a redundant production build first.
4. From MCP, `ship` hands the in-place build/replacement to `mso-self-update.service`; that handoff means **scheduled**, not deployed.
5. Poll `systemctl --user is-active mso-self-update.service` and `~/.mso/self-update.log` until the unit is inactive and the log ends in `UPDATE OK`. Never use fixed sleeps as proof.
6. Verify `mso.service` is active, `/api/health` reports the new build, and the CSS/JS assets
   referenced by live HTML have the expected MIME types from `frontend/svelte/build/`.
7. Run the live smoke test and `screen_capture` when UI changed.
8. Call `workflow_finish(success=true)` only after all requested runtime proof passes.

`git push` alone is not deployment. The production checkout's `frontend/svelte/build/` is live:
build then restart immediately, never restart before build, and never leave an in-place build
without the matching restart. Atomic promotion of a staged bundle is
`scripts/lib/promote-next-build.sh` (`promote_staged_svelte_build`), invoked by
`scripts/self-update.sh`. `nohup` is not a detach boundary inside `mso.service`; the service
manager terminates the whole cgroup. The owner transient user unit is the supported long-running
release boundary.
