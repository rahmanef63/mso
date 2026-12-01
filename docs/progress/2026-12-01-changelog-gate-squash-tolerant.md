# 2026-12-01: the changelog gate now survives a squash merge

## What was wrong

The gate added in #434 was still wrong in one direction, and `main` proved it immediately: the
merge commit `bcab95e6` (PR #435) failed `Verify` at the same step #434 was supposed to fix.

```
docs/CHANGELOG.md is stale — commit changes first, then run: node scripts/gen-changelog.mjs
error: script "check" exited with code 1
```

The cause is not the old deferral. It is that `--check` compared the file to the generated text
with **byte equality**, and byte equality cannot survive a squash merge of a multi-commit PR:

- the branch had two commits, so the generated file listed **two** lines;
- the squash collapsed both into **one** subject with one `(#435)` suffix;
- so `main` regenerated **one** line while the committed file held **two**.

The extra line describes a change that really shipped, so the file was not lying. The gate was
refusing a superset.

## Change

`scripts/gen-changelog.mjs --check` now asks a different question: **does every commit in history
have a line?** A missing line is the only thing that makes the changelog untrue, so that is what
fails. An extra line is accepted.

That still catches the original defect from #423..#432, where a landed commit had no entry at all.

`scripts/changelog-gate.test.ts` grows a case that builds a real repo, generates the file, appends
a line to simulate the branch's second commit, asserts the gate passes, then removes a required
line and asserts it fails with `missing entries`. With the old script the test fails; with the fix
it passes.

Both files are compressed to stay under the 220-line architecture ratchet rather than raising it.

## Verification

```sh
node scripts/gen-changelog.mjs --check   # exit 0, "changelog: current."
npx vitest run scripts/changelog-gate.test.ts   # 7 passed
node scripts/check-architecture.mjs      # filesOver220 47 / max 47 PASS
```

Behavioural check, not just green tests: trimming the changelog to 40 lines makes the gate report
the missing commit subjects by name, and restoring it returns exit 0.

## Remaining

`main` at `bcab95e6` stays red until this lands. The next `Verify` on `main` is the proof.
