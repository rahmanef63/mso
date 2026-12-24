# 2026-12-25 | Keep search and window gestures reversible

The active command could move beyond the visible list when wrapping from the first
to the last item. A long unbroken query could also put the reset control outside
a phone viewport. Search now keeps focus in the input, scrolls the selected result
into view, handles cancellation during loading, and preserves the shell's icon
and sizing conventions. Integration workspace initials stay decorative.

The pointer that starts a window gesture owns its preview until release.
Cancellation, capture loss and Escape discard the preview, including when
dragging from maximized. The top macOS resize grips sit above the title bar.

Keyboard, touch and resize checks cover fast repetition, cancellation, focus
return, minimum targets, and narrow layouts. No runtime or permission changes.

Interaction references from [Open UI by 21ar](https://github.com/21ar/open-ui/tree/9cb21bdeb84792eefdb07a08a99145890113c048/guides/references)
include Spotlight 1962132772, Linear 1379141033, Widget Resize 1501999678 and
Cosmos 1827049989. The implementation uses MSO's existing components and assets.
