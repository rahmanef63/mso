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

## What changed during review

- In Finder, the regular and compact search fields use the toolbar sizes
  130 × 36 and 130 × 24. The folder commands stay clear of a taller window
  title even when just the content pane is only 420 pixels wide.
- Closing a child preview restores its row. Overlay scrollbars keep a
  12-pixel strip clear of the frame. Open docs, create Review, create
  Assets inside it, return Home, expand both levels and hover Assets.
  The nested action must open that exact folder. Also try a right-click
  five pixels inside the row end, dismiss with Escape, then resize.
- Desktop pointers retain the compact 20-pixel list. Small targets flagged
  at that density remain an accessibility limitation. Control Center's
  High Contrast setting and a system request for more contrast increase
  the minimum row and control size to 24 pixels. Coarse pointers keep
  the touch layout.
- A rejected or duplicate name disables Create until the next input.
  A temporary write error keeps the name available for retry.
- On touch screens, selection uses two groups in one row. At large text
  sizes a focused caption appears above its control without moving
  the tap target. On iPad, view choices and folder actions are separate.
  The storage footer names the primary folder during a secondary preview.
- In a synthetic build, open `/files?demo=1`, add `&device=phone` to
  check the phone preset or `&device=ipad` to check iPad at the available
  width. The latter choice is scoped to this entry route and demo build.

## Verification history

The integrated checkpoint at 7cce74d1 passed 102 focused Node checks,
six production Files action profiles and 39 browser assertions on the
offline demo. Its separate shell restoration assertion failed. A subsequent
change constructs the demo preference before restoring the local choice.
The original shell wiring test is intact. An edge probe also found that
overlay scrollbars could expose a resize grip in WebKit on Linux. Verify
both fixes on the latest head. The draft PR carries exact revision results.
