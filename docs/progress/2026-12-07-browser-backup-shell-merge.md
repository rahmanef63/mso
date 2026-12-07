# Browser backup import no longer resets shell fields it never carried

## Problem

`sv:shell` is the one preference key both builds share, but the shapes differ. v1
stored `{ desktop, mobile }`; this build stores nine fields in the same key.
`validateStoredValue` normalized an imported row with `DEFAULT_SHELL_PREFS` as the
fallback, so a v1 backup rewrote `dockPosition`, `dockVisibility`, `dockGrouped`,
`menuBarStats` and `menuBarAiUsage` to defaults even though the file never
described them.

Evidence for the regression: the local audit commit `89f0d5ec`
(`tests/browser-backup-v1-field-merge-gap.test.ts`) pinned the reset on the
pre-fix build.

## Change

- `frontend/svelte/src/lib/settings/backup-shell-row.ts` (new, 44 lines): the
  `sv:shell` half of the import, kept out of `browser-backup.ts` so that file stays
  under the 220-line architecture ratchet.
  - `shellPrefPatch()` keeps only the fields the file carried **and** this build
    accepts. A field is included when normalizing it alone returns the file's
    value, so an explicit default (`dockGrouped: false`) is still applied while an
    unusable member is dropped per field.
  - `mergeShellRow()` merges that patch over the stored row
    (`readLocalShellPrefs` + `normalizeShellPrefs`).
- `frontend/svelte/src/lib/settings/browser-backup.ts`
  - `validateStoredValue` stores the patch instead of a default-filled row.
  - `restoreBrowserPrefs` routes `sv:shell` through `mergeShellRow`. Other keys
    are written unchanged, `sv:dock` stays unknown, denied keys stay refused, and
    the capture-before-write rollback path is untouched.

## Verification

```
node --experimental-strip-types --test \
  tests/browser-backup-shell-merge.test.ts \
  tests/browser-backup.test.ts
-> 18/18 pass
svelte-check -> 0 errors, 0 warnings
```

Covered: synthetic v1 partial row preserves all five unrelated fields; other
allowlisted keys in the same file still apply; explicit imported values win,
including a field set to its default; a full v2 row still restores whole;
malformed rows are skipped with the stored row untouched; one unusable member
does not reset the rest; denied and unknown keys are still refused; a quota
failure still rolls back both the earlier write and the merged row.

## Limits

- Synthetic in-memory storage; no browser run, real user data, runtime or
  deployment.
- `browser-backup.test.ts` previously asserted the default-filled row from
  `validateStoredValue` for `sv:shell`; that assertion encoded the reset and was
  updated to the patch contract.
- A stored `sv:shell` row this build cannot parse is still treated as absent
  (defaults), which is pre-existing behaviour.
