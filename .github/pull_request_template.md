## Summary
- Change:
- Risk/rollback:

## Validation
First contribution? Fill in what you ran and write "not run" for the rest. See
[CONTRIBUTING.md](https://github.com/rahmanef63/mso/blob/main/CONTRIBUTING.md#your-first-pull-request).
Maintainers and coding agents must fill in every line.
- Exact branch / HEAD SHA:
- Targeted regression tests:
- `bun run pr:local`: PASS / FAIL / BLOCKED (evidence):
- `bun run pr:security`: PASS / FAIL / BLOCKED (evidence):
- Missing tooling or environment constraints:

- [ ] `docs/CHANGELOG.md` regenerated with `node scripts/gen-changelog.mjs` after the last commit.

## Before merge (maintainer)
- [ ] All required GitHub CI and security jobs pass on the **latest HEAD**.
- [ ] No new unresolved CodeQL/code-scanning security alerts.
- [ ] All review threads resolved after actual fixes.
- [ ] Test, build, security evidence matches the reviewed commit.
- [ ] Deployment not claimed until changes reach `origin/main` and runtime verified.

**Policy:** If any preflight check is incomplete, open or leave this PR as **Draft**.
Never bypass required checks, hide parser failures, or dismiss security findings
to manufacture a green status.
