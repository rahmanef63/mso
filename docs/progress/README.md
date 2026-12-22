# Conflict-free per-PR progress notes

To avoid recurring merge conflicts at line 1 of `docs/PROGRESS.md` when multiple branches or PRs are open in parallel, new PRs add one standalone file here:

```text
docs/progress/YYYY-MM-DD-<short-slug>.md
```

- `docs/PROGRESS.md` remains the canonical historical archive for prior entries.
- Each PR owns its own file under `docs/progress/`, so parallel PRs never collide on the same top lines.
- `docs/CHANGELOG.md` is generated, never hand-edited. CI checks it strictly on every pull request: commit your changes, run `node scripts/gen-changelog.mjs`, then commit the result with a `docs(changelog):` subject.
