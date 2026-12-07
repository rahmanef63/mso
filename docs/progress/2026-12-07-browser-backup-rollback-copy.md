# Browser backup failure copy separates a complete rollback from a failed one

## Problem

Settings -> Browser backup shows the flow error verbatim as `role="alert"`. A
refused storage write produced one sentence for both outcomes, and the flow
appended a suffix when the rollback failed, so the alert could say both:

```
This browser refused the write (storage is full or blocked). Your current
preferences were kept. Some values may not have been restored.
```

Reproduced on `89d2a490` with synthetic storage whose second write throws and
whose rollback of the first write also throws.

## Change

- `frontend/svelte/src/lib/settings/browser-backup.ts`: the refusal message now
  depends on `rolledBack`. Complete rollback: "No changes were made; your current
  preferences were kept." Failed rollback: "Some values may not have been
  restored. Review your settings."
- `frontend/svelte/src/lib/settings/browser-backup-flow.ts`: `confirm()` passes
  `res.error` through instead of appending its own suffix. One place owns the
  promise.

## Verification

```
node --experimental-strip-types --test \
  tests/browser-backup-rollback-copy.test.ts \
  tests/browser-backup.test.ts \
  tests/browser-backup-flow.test.ts
-> 18/18 pass
svelte-check -> 0 errors, 0 warnings
node scripts/check-architecture.mjs -> healthy (browser-backup.ts 217 lines)
bun run check:features -> healthy within ratchets
```

The new regression covers both outcomes with no reload, no pending import left
behind, the untouched key outside the file, and the exact promise each outcome is
allowed to make (`No changes were made` only when the rollback really completed;
`Review your settings` and no "kept" claim when it did not).

## Limits

- Synthetic in-memory storage; no browser run, runtime or real user data.
- Independent of the `sv:shell` merge fix in #454 - this branch is based on
  `89d2a490` and touches only the two flow files plus one new test.
- The copy change is user-visible; the wording is asserted by the tests rather
  than by a screenshot.
