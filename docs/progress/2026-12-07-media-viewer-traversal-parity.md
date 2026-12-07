# Media viewer sibling traversal parity with v1

## Problem

The v1 -> v2 migration replaced `frontend/slices/media-viewer` with
`frontend/svelte/src/lib/media`. Nothing in the live parity evidence recorded whether the
viewer still pages through a folder the way v1 did, so a regression in ordering or in which
entries are pageable would go unnoticed.

`docs/parity/EVIDENCE.md` is scoped to Nakama agent parity (its JSON snapshot and manifest
validator), so it is the wrong place for a media row. This note is the local evidence instead.

## What v1 did

`frontend/slices/media-viewer/lib/use-siblings.ts` (read at `0c324015^`) listed the parent
directory once, then:

- kept only `entry.kind === "file"` entries;
- kept only names whose `kindForName` was previewable;
- preserved the host listing order (no re-sort);
- wrapped with `items[(index + delta + items.length) % items.length]`;
- on a listing error, set `items = []` (a folder with no arrows, not an error surface).

## Change

None in product code. `frontend/svelte/tests/media-traversal-order.test.ts` pins the contract
against the real `readMediaSiblings`, `stepSibling` and `siblingIndex` helpers with synthetic
`/api/v1/fs/list` fixtures:

1. Host order is preserved and directories plus unsupported files (`.zip`, `.exe`) never enter
   the pager, while a textual `.md` stays pageable.
2. Paging wraps through the filtered list and never lands on an unsupported entry.
3. A folder with no previewable file yields no siblings and therefore no arrows, matching v1's
   swallowed-listing-error behaviour. `MediaViewerApp.svelte` also catches the listing error and
   sets `siblings = []`, confirmed by reading the component.

## Verification

- `node --experimental-strip-types --test tests/media-traversal-order.test.ts tests/media-formats.test.ts`
  -> 12/12 pass (3 new traversal tests, existing format tests unaffected).
- `isPreviewable` itself was already covered in `tests/media-formats.test.ts`; this adds the
  ordering, filtering and wrap behaviour that was untested.

## Limits

- Node-only unit evidence. No browser run, no build, no service or runtime change.
- Fixtures are synthetic in-memory listings, not a real host directory.
- v1 was read from the archived commit `0c324015^`, not a running v1 instance.
- `docs/parity/EVIDENCE.md` and `docs/HERMES-INTEGRATION.md` were already stale at the time of
  this check; neither was edited.
