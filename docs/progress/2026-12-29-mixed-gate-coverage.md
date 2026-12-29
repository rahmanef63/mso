# Keep documentation checks on mixed changes

The files view update combined Svelte edits with a changelog and progress note.
The local selector kept the Svelte checks but dropped the documentation checks.
The same gap affected Rust and library changes.

The planner now adds documentation checks and contract tests to the selected
code checks. The fast push gate runs both sets of tests. Rust workspace tests
use the committed lockfile. Git reports both sides of a rename, so moving code
into a Markdown file still checks the deleted code. If a Git query fails, the
planner falls back to full verification.

Run `bun run gate:plan --range 41af659f..58873eae` to inspect the original
mixed change. Run `bun run test scripts/ci/affected.test.ts` for the regression
tests. Full release verification and hosted security checks remain separate.
