# Git fetch refspecs are not self-healing - 2026-11-30

## What stopped

Every `git fetch`, `git pull` and `git fetch --prune` in the live checkout died:

```text
fatal: couldn't find remote ref refs/heads/fix/e2e-smoke-immutable-assets-20261128
```

`.git/config` carried 13 `remote.origin.fetch` lines, 11 of them pinned to a single
branch name. Tooling adds those when it wants one branch; git only ever writes the
wildcard. Ten of the eleven named branches had already been deleted on the remote, so
the refspec list itself was the failure.

The trap is that `git fetch origin main` still worked. Every surface that fetches through
the refspec list (bare `git fetch`, `git pull`, `git fetch --all`, `--prune`) failed, and
the error reads like a network or credential problem, so the checkout looked unrepairably
broken while main was fine. This is on the critical path for every agent in the fleet:
sync first, then work.

## What changed

- `scripts/cli/doctor-git.sh` (new): `doctor_narrow_fetch_refspecs`,
  `doctor_narrow_fetch_branches`, `doctor_repair_fetch_refspecs`,
  `doctor_report_fetch_refspecs`.
- `scripts/cli/doctor-json.sh`: the `git fetch refspecs` check, so `mso doctor --json`
  reports it too.
- `scripts/cli/commands-host.sh`: prose `mso doctor` line, repaired by `mso doctor --fix`,
  which now documents the refspec rewrite in its closing note.
- `docs/TROUBLESHOOTING.md`: symptom, why `git fetch origin main` still succeeds, and the
  two-command fix.
- `scripts/cli/doctor-fetch-refspecs.test.ts`: 4 cases - wildcard is clean, a narrow
  refspec is named, repair restores the wildcard per remote without touching wildcards on
  other remotes, and `mso doctor` on this checkout does not report a false failure.

Repair is deliberately narrow: it rewrites each narrow refspec of the SAME remote back to
`+refs/heads/*:refs/remotes/<remote>/*`. The wildcard is a superset, so no ref that was
fetchable becomes unreachable, and no remote URL, credential or branch is touched. It runs
before the login checks because a checkout that cannot fetch cannot update.

The check lives in `scripts/cli/doctor-git.sh` rather than inside `doctor-json.sh` or
`commands-host.sh` because both were at the `filesOver220` architecture ratchet boundary;
the new file is the honest alternative to raising a ratchet for one check.

## Verification

- `bun run gate:smart` -> `✅ smart-gate passed (mode=full)` (filesOver220 47/47).
- `bunx vitest run scripts/cli/doctor-fetch-refspecs.test.ts scripts/cli/doctor-managed-apps.test.ts`
  -> 2 files, 9 tests passed.
- `bash -n` on the three touched shell files.
- Live proof on this host: added a refspec for a nonexistent branch, `git fetch origin`
  returned 128 with the reported error; after `mso doctor --fix` restored the wildcard,
  `git fetch origin` returned 0 and pruned 14 deleted remote-tracking branches.

## Not done

- The tooling that wrote the narrow refspecs was not identified. Doctor now reports and
  repairs the state, but the writer should be found so this stops recurring.
- `doctor-managed-apps.test.ts` still passes, but doctor has no coverage assertion for the
  full prose check ordering; this PR adds only the new check's cases.
