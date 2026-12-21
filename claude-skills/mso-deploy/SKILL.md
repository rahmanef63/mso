---
name: mso-deploy
description: "Ship MSO safely using its verified release path: preflight, out-of-tree verification, commit and push gates, build then restart, health and chunk checks, and visual proof."
metadata:
  mso:
    risk: high
    policy: verify-ship-prove
---

# /mso-deploy — production release recipe

Call `mso_workflow(action="start")` with the complete change and deployment intent, then carry its exact `workflow_id` on every operational call. Confirm the resolved project is the production MSO checkout and inspect `CLAUDE.md` plus the top of `docs/PROGRESS.md` before shipping.

## Required order

1. Run the smallest targeted tests, then `bun run svelte:check`, `bun run check:features`, and
   `bun run verify` (which includes the documentation/skill checks and path-gated Svelte
   verification).
2. Review `git diff --check` and the final diff/stat, and write your progress note as a
   standalone `docs/progress/YYYY-MM-DD-<slug>.md` file. Generate `docs/CHANGELOG.md`
   using `node scripts/gen-changelog.mjs` from committed history. Leave `docs/PROGRESS.md` alone.
3. Obtain explicit authorization for publishing, merging and deployment. If the owner is
   updating live, stop after the authorized repository work. For an authorized release,
   run `bun run ship "<conventional commit>"`. Its pre-push gate performs the authoritative
   out-of-tree Svelte build for the committed SHA; do not run a redundant production build first.
4. From MCP, `ship` hands the in-place build/replacement to `mso-self-update.service`; that handoff means **scheduled**, not deployed.
5. Poll `systemctl --user is-active mso-self-update.service` and `~/.mso/self-update.log` until the unit is inactive and the log ends in `UPDATE OK`. Never use fixed sleeps as proof.
6. Verify `mso.service` is active, `/api/health` reports the new build, and the CSS/JS assets
   referenced by live HTML have the expected MIME types from `frontend/svelte/build/`.
7. Check `mso update status` from any directory. For a Rust-fronted install require the
   running executable to match the release artifact and the checkout SHA from native
   `/healthz`. A standalone Bun result cannot attest to a Rust proxy. If the check fails,
   follow `mso-service-debug` and leave the update pending until the operator resolves it.
8. Through the intended MCP client, perform one authorized read such as `mso_skill(action="search")`
   for `mso-agent-bootstrap`. Verify the intended profile, field names and returned ID.
   Run the live smoke test and `mso_browser(action="capture")` when UI changed.
9. Call `mso_workflow(action="finish", success=true)` only after all requested runtime proof passes.

`git push` alone is not deployment. The production checkout's `frontend/svelte/build/` is live:
build then restart immediately, never restart before build, and never leave an in-place build
without the matching restart. Atomic promotion of a staged bundle is
`scripts/lib/promote-next-build.sh` (`promote_staged_svelte_build`), invoked by
`scripts/self-update.sh`. `nohup` is not a detach boundary inside `mso.service`; the service
manager terminates the whole cgroup. The owner transient user unit is the supported long-running
release boundary.
