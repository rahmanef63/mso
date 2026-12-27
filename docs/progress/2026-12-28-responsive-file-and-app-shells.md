# Responsive Files, Settings, menus, Alfa and Processes

Files uses one directory model across desktop, tablet and phone. Window width and pointer type choose the layout. On a fine pointer the toolbar is 40 px high from 800 through 1049 px, then 55 px at the standard text size. The grid preserves the aspect ratio of image previews and still handles unavailable thumbnails and failed originals. Icons, List, Details and Tree remain the four existing views.

Settings keeps the same model catalog, form and unsaved selection as the navigation changes. Keyboard focus follows the current section when the sidebar collapses. The desktop and touch menus retain the existing action handlers. The demo takes its default text scale from the shared shell preference.

Alfa can keep a conversation beside the thread list at 840 px, with the inspector overlaying the conversation until 1100 px. Processes retains six fields and fits them in two lines on phones. The summary fits beside the table in a wide desktop window. The tablet shell uses the available width while an app is open.

## Regression checks

- The window suite covers resizing, preserving drafts, opening a process detail, switching Files views, image fallback and menu focus.
- The Files action, gesture and PDF suites cover selection, activation and the existing viewer handoff.
- The OS matrix checks shared presentation changes across shells. The assistant room fixture exercises light and dark conversations on desktop and phone.
- After building in `frontend/svelte`, run `node tests/workspace-review.mjs --apple` there to review each registered app at 1512 × 982, 1210 × 834 and 402 × 874. The tablet profile uses the same iOS shell as the phone. The check covers app opening, control sizes, split words and overflow with synthetic data. Visual comparisons need a separate review.
