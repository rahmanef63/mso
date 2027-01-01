# Files review for desktop and touch windows

## Scope

The starting point is the Files work at 9bd56cdb, applied to c1a1722f.
The source includes other experiments. Only Files, its interaction checks,
and the offline demo device selector are included here. The installer,
update recovery, Settings, application registry and authentication are unchanged.

## What to check

- Expand a folder in the Finder list. Inspect a nested file, close its preview
  and verify the parent remains open. Resize the window and collapse its rail.
- Open a file menu near the right edge. Check keyboard dismissal and focus.
  Type a folder name and check validation and touch sheet resizing.
- On a phone, use Select and Done, read Markdown or its source, protect
  unsaved edits, then clear an empty search. On a tablet, navigate between
  Home and Projects and check usage totals and Split View.
- Keep drafts and selection specific to the current window. Device links
  apply only while the offline demo is active.

Browser checks use synthetic data. The private visual review distinguishes
matching states from partial component examples. Native Apple environments
and final visual approval remain separate from automated checks.
