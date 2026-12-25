# iPhone Home and Mac workspace

The iPhone grid showed the same launchers as the Dock. Library search excluded
those apps, so searching for Files could return nothing. Home now partitions the
role-filtered registry into four Dock slots and up to seven grid apps. Library
search uses the entire allowed catalog. Split view keeps its Dock entry.

The Home pull gesture uses the existing swipe tracker. Only the empty area can
open Search. The top edge still belongs to Control Center. A lifted pointer
commits the final direction. Reversal, cancellation, Escape and losing focus
discard the gesture. Minimized iOS frames stay mounted and hidden.

The iPhone monitor shows CPU and memory with Details for the remaining readings
and refresh controls. Control Center holds the shell picker and account action.
On macOS the MSO, View and Help menus provide these actions and shortcuts, with
fallbacks in MSO when space is limited. The Files header and folder toolbar use
one surface. Narrow Finder windows move Upload and Refresh into More commands.
Search shares its command engine across the five shells.

Interaction references by [21ar, Open UI](https://github.com/21ar/open-ui/tree/9cb21bdeb84792eefdb07a08a99145890113c048)
include Spotlight 1962132772, Linear 1379141033, Folder Expand 1745417042,
Widget Resizing 1501999678 and Craft 1418286611. The MSO implementation uses
existing app artwork, registry entries, design tokens and host callbacks.

## Review

Use the synthetic phone landscape and window shell suites. Compare 320 and
390 px, landscape, 640 and 641 px, a narrow Files window, and 200% zoom in
both themes with reduced motion and reduced transparency. Confirm viewer,
operator and owner results, keyboard focus, touch cancellation, retry and
session continuity. Check the other three shells for regressions.

The initial in-memory run passed 59 selected Node tests. Svelte 5.61.1
compiled 14 changed components for client and server. Server-rendered Home,
Library, menu bar, palette and Files header checks used fixture props. These
checks do not establish browser layout or replace the full repository gates.

## Rollback

Revert the UI change as one unit and regenerate the changelog through the
normal release workflow. No preferences, persisted data, native host changes or
migrations need reversal.
