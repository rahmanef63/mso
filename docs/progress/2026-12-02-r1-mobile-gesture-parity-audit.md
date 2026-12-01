# 2026-12-02: independent verification of regression R1 (mobile gestures)

Verification lane only. No source file was modified. This note is the only artifact.

- Checkpoint v1 (read-only copy): `/tmp/mso-v1-chk` at `f3159e3` (2026-11-22, ancestor of HEAD).
- Verified tree: worktree HEAD `865fde38` (`fix(self-update): give the asset-graph probe the helper 60s ceiling (#438)`).
- Method: static read of both trees (grep for `onPointer|onTouch|onWheel|onContextMenu|onDoubleClick|setPointerCapture|touch-action`, then line-by-line reading of every hit and its caller). No browser run, no device run.

## What the two trees actually contain

At the checkpoint the shipped UI was React under `frontend/slices/`. That tree owns every
gesture. `frontend/svelte/src/lib/shell/` at `f3159e3` holds 14 Svelte components and has **no**
`IosHomeScreen.svelte`, `MissionControl.svelte` or `AppleSheet.svelte`:

```sh
ls /tmp/mso-v1-chk/frontend/svelte/src/lib/shell/*.svelte | wc -l
# 14: ClipboardPanel CommandPalette ControlCenter DesktopIcons ForceQuitModal InspectorPanel
# LazyModals LazyWindowBody LockScreen NotificationToast ShellSettingsApp ShortcutHelp
# WidgetsBar WindowFrame
```

So those three v2 components are new owners, not migrated ones. Any v1 gesture that has no
handler in them was dropped at the cutover, not relocated into an existing counterpart.

## Verdict summary

| Result | Count |
|---|---|
| v1 touch/gesture affordances audited | 62 |
| Still owned by an explicit v2 handler (same, improved, or parity behaviour) | 18 |
| Kept but moved to an explicit control (gesture became a button or a single click) | 10 |
| Partially kept (one gesture became several, some halves gone) | 4 |
| **Lost: no handler and no equivalent control anywhere in v2** | **26** |
| Not a regression (already tap-only or absent in v1, or nothing to keep) | 4 |

The important split is between the last two rows. A recents card that closed on swipe-up and now
closes on a visible button is a *relocation*. A desktop that rubber-band selected, dragged icons,
and opened Mission Control on a hot corner is a *loss*, because v2 offers no replacement path at
all.

## Affordance map

Line numbers are the exact handler in each tree. `ABSENT` means no handler and no equivalent
control anywhere in the v2 tree.

### iOS home and app layer

| # | v1 affordance | v1 owner | v2 owner | Verdict |
|---|---|---|---|---|
| 1 | Home indicator tap opens switcher | `appshell/components/home-indicator.tsx:61` | `shell/IosHomeScreen.svelte:547` (`onclick={goHome}`) | Partial, tap now goes home; no switcher exists in v2 |
| 2 | Home indicator quick swipe up goes home | `home-indicator.tsx:63` | `shell/IosHomeScreen.svelte:547` (`onclick={goHome}`) | Moved to button |
| 3 | Home indicator swipe up + hold opens switcher | `home-indicator.tsx:63` | ABSENT | Lost |
| 4 | Home indicator horizontal swipe switches app | `home-indicator.tsx:48-51,62` | ABSENT | Lost |
| 5 | Home indicator pointer capture (Safari touch reclaim) | `home-indicator.tsx:27` | ABSENT | Lost |
| 6 | Notch pull-down, left half opens Notification Center | `mobile-home.tsx:63-84` | ABSENT, v2 iOS has no notification surface | Lost |
| 7 | Notch pull-down, right half opens Control Center | `mobile-home.tsx:63-84` | `IosHomeScreen.svelte:338` explicit CC button | Moved to button |
| 8 | In-app top strip pull-down, left/right split | `mobile-shell.tsx:108,204` | ABSENT (`MobileAppBar.svelte:52,80,101` are buttons) | Lost |
| 9 | Home background long-press or right-click opens shell menu | `mobile-home.tsx:87,93` | ABSENT, `IosHomeScreen.svelte` has zero `oncontextmenu` | Lost |
| 10 | App icon long-press 450 ms opens quick actions | `mobile-home-parts.tsx:85-107,151` | ABSENT, no hold timer anywhere in v2 | Lost |
| 11 | App icon right-click opens quick actions | `mobile-home-parts.tsx:152` | ABSENT | Lost |
| 12 | Grid swipe up opens search | `mobile-home-parts.tsx:109-131,137` | `IosHomeScreen.svelte:459` search pill | Moved to button |
| 13 | Horizontal pager swipe plus page dots | `mobile-home.tsx:111-112,151-153` | ABSENT, v2 home is one fixed page of 7 apps | Lost |
| 14 | Switcher card swipe up closes the app | `mobile-switcher.tsx:82,92,97` + `hooks/use-swipe-close.ts:11` | ABSENT, no iOS switcher in v2 | Lost |
| 15 | Notification sheet swipe-up dismiss affordance | `mobile-notifications.tsx:98-99` (comment plus tap only, no swipe handler in v1 either) | ABSENT, and no iOS notification sheet in v2 | Not a regression |
| 16 | Mobile dialogs drag-dismiss (vaul Drawer) | `primitives/responsive-dialog-shell.tsx:74` | ABSENT, v2 `AppleSheet.svelte:96` grabber is explicitly non-draggable | Lost |
| 17 | iOS control center top sheet | `control-center/components/control-center.tsx:24` (`side="top"`, no drag in v1 either) | `shell/ControlCenter.svelte:302` backdrop close | Parity, nothing to lose |

### Android

| # | v1 affordance | v1 owner | v2 owner | Verdict |
|---|---|---|---|---|
| 18 | Pull-down shade, left half notifications, right half CC | `hooks/use-pull-down.ts:10-39`, `shells/android/android-shell.tsx:111,152` | `shell/AndroidShell.svelte:218` Shade button | Moved to button |
| 19 | Recents card swipe up closes the app | `shells/android/android-parts.tsx:97,108-119` | `shell/AndroidShell.svelte:607-611` Close button | Moved to button |
| 20 | Recents card inner control stops the swipe | `android-parts.tsx:128` | n/a, no swipe to stop | Not applicable |
| 21 | Android hardware or browser Back closes the active layer | `shells/android/use-android-browser-back.ts:13,48-53` | ABSENT, `AndroidShell.svelte:482-489` only wires the on-screen buttons; `AndroidShell.svelte` has no `history` or `popstate` | Lost |
| 22 | Nav Back / Home / Recents taps | `android-shell.tsx` nav buttons | `AndroidShell.svelte:482,487,495` | Retained |

### Desktop windowing

| # | v1 affordance | v1 owner | v2 owner | Verdict |
|---|---|---|---|---|
| 23 | Titlebar drag to move | `components/window.tsx:113,131` | `shell/WindowFrame.svelte:441` | Retained |
| 24 | Titlebar double-click maximizes | `window.tsx:114,132` | `WindowFrame.svelte:442` | Retained |
| 25 | Titlebar right-click menu | `window.tsx:115,133` | `WindowFrame.svelte:443` | Retained |
| 26 | Resize handles | `window.tsx:170` (4 handles) | `WindowFrame.svelte:587` (8 handles, `RESIZE_HANDLES`) | Retained, improved |
| 27 | Snap flyout swallows pointerdown so it does not drag the window | `components/snap-layouts.tsx:68,89` | `WindowFrame.svelte:519,533` (`onpointerdown={stopFocus}`) | Retained |
| 28 | Rubber-band desktop selection | `features/desktop-icons/desktop-icons.tsx:191-224`, armed at `macos-shell.tsx:79` and `windows-shell.tsx:74` | ABSENT, `WorkspaceRoot.svelte` has no `onpointerdown` on the stage | Lost |
| 29 | Desktop icon drag to reposition | `desktop-icons.tsx:74-111` | ABSENT, `shell/DesktopIcons.svelte` is a static grid, click only (`:38`) | Lost |
| 30 | Desktop icon double-click opens | `desktop-icons.tsx:112` | `DesktopIcons.svelte:38` single click | Moved to single click |
| 31 | Desktop icon right-click menu | `desktop-icons.tsx:113` | ABSENT for icons, only the bare stage has `WorkspaceRoot.svelte:852` | Lost |
| 32 | Desktop widget drag | `features/widgets/components/desktop-widgets.tsx:49-63,89-92` | ABSENT, `shell/DesktopWidgets.svelte` has zero pointer handlers | Lost |
| 33 | Desktop widget right-click size/remove menu | `desktop-widgets.tsx:94` | `shell/WidgetCard.svelte:46,50` resize and remove buttons | Moved to buttons |
| 34 | Dock magnification on pointer move | `components/dock.tsx:176` | `shell/MacosDock.svelte:266,134` (`pointerType !== "mouse"` guard kept) | Retained |
| 35 | Dock icon right-click | `dock-parts.tsx:118` | `MacosDock.svelte:298` | Retained |
| 36 | Hot corner top-right opens Mission Control | `components/hot-corners.tsx:44,55` | ABSENT, no hot corner module in v2 | Lost |
| 37 | Hot corner bottom-left opens Spotlight | `hot-corners.tsx:45` | ABSENT | Lost |
| 38 | Hot corner bottom-right shows desktop | `hot-corners.tsx:46` | ABSENT | Lost |
| 39 | F3 toggles Mission Control or Task View | `hooks/use-overview-key.ts:8-18`, `macos-shell.tsx:51`, `windows-shell.tsx:36` | ABSENT, v2 `WorkspaceRoot.svelte:485-497` handles only Cmd-K, `?` and Escape | Lost |
| 40 | Desktop right-click menu | `macos-shell.tsx:78`, `windows-shell.tsx:73` | `WorkspaceRoot.svelte:852` | Retained |
| 41 | Window overview card click and close | `shells/window-overview.tsx:60-86` | `shell/MissionControl.svelte:128,170` | Retained |
| 42 | Menu bar outside-click close | v1 menu bar closed from its window click handler (no `addEventListener` in `components/menu-bar.tsx`; the close path is the dropdown's own click-away) | `shell/MacosMenuBar.svelte:211` (`svelte:window onpointerdown`) | Retained, now explicit |

### Feature surfaces

| # | v1 affordance | v1 owner | v2 owner | Verdict |
|---|---|---|---|---|
| 43 | Terminal key bar must not steal xterm focus | `os-terminal/components/key-bar.tsx:113,119,133,164` | `terminal/TerminalKeyBar.svelte:51-53,109` (plus 65, 77, 88, 99) | Retained |
| 44 | Files long-press 500 ms opens the context menu on touch | `files-manager/hooks/use-long-press.ts:12-13,39-60`, `file-item.tsx:86,115,180` | ABSENT, no long-press anywhere in v2; `files/FilesEntryMenu.svelte:61` is a visible menu button | Moved to button |
| 45 | Files double-click opens (desktop) | `file-item.tsx:113,178` | `files/FilesGridView.svelte:123`, `FilesListView.svelte:74`, `FilesExplorerTable.svelte:121` single click | Moved to single click |
| 46 | Files right-click context menu | `file-item.tsx:114,179` | ABSENT as a right-click, `FilesEntryMenu.svelte:61` replaces it | Moved to button |
| 47 | Files internal drag-move between folders and sidebar | `files-manager/hooks/use-dnd.ts:21-78`, `file-item.tsx:110-111,175-176` | ABSENT, `files/FilesManager.svelte:137` keeps only external upload `ondrop` | Lost |
| 48 | Files touch: one tap selects and opens | `file-item.tsx:87-91` | single click activates (`files-select-actions.ts:73-85`) | Retained |
| 49 | Image editor mobile sheet grip drag resizes the pane | `image-editor/components/mobile-shell.tsx:37-61` | ABSENT, v2 `creative/ImageEditorApp.svelte` has no mobile shell | Lost |
| 50 | Image editor wheel zoom plus two-finger pinch plus touch pan | `image-editor/hooks/use-stage-view.ts:84-102`, `stage/editor-stage.tsx:93-96` | ABSENT, `creative/ImageEditorStage.svelte` has pointer tools only, no `onwheel` and no pinch | Lost |
| 51 | Image editor crop handles | `stage/crop-overlay.tsx:35,62-67` | `creative/ImageEditorCropOverlay.svelte:33,62-63,70-75` | Retained |
| 52 | Image editor selection handles | `stage/selection-overlay.tsx:27,68-73` | ABSENT, no selection overlay in v2 | Lost |
| 53 | Image editor brush and mask touch strokes | `stage/mask-surface.tsx:73-77`, `stage/paint-layer.tsx:114-118` | `ImageEditorStage.svelte:119,204-207` pointer brush and eraser | Retained, pointer input instead of touch events |
| 54 | Reel clip pointer drag move, resize, trim-in | `reel-editor/components/clip-block.tsx:36-44` | ABSENT as drag, `creative/ReelTimeline.svelte:145-147` move/delete buttons, `ReelTrimHandle.svelte:74` trims only | Partial |
| 55 | Reel timeline pointer scrub on the ruler | `reel-editor/components/timeline.tsx:137,163` | `ReelTimeline.svelte:107` click scrub only, plus range input at `:92-99` | Partial |
| 56 | Memory graph pan, node drag, wheel zoom, double-click open | `memory-graph/components/graph-canvas.tsx:56-90` | `memory-graph/MemoryGraphCanvas.svelte:128-131,133,146-147,149,184,190` | Retained |
| 57 | Workflow canvas pan, node drag, port connect, wheel zoom | `workflows/components/workflow-canvas.tsx` via `@xyflow/react@12.12.1` (pan/zoom built in), `:75` nodrag stop | `workflows/WorkflowGraphCanvas.svelte:57-70,113,120,140,150,155,177`: pan and node drag kept, wheel and pinch zoom gone, zoom is button-only at `:96-99` | Partial |
| 58 | Assistant mention list selects on pointerdown, not click | `appshell/components/chat-composer.tsx:153` | ABSENT, no mention list in `assistant/ChatComposer.svelte` | Lost |
| 59 | Dashboard chrome right-click menu | `shells/dashboard/dashboard-shell.tsx:96` | ABSENT, `shell/DashboardShell.svelte` has zero `oncontextmenu` | Lost |
| 60 | Alfa sheet grabber (affordance only, not draggable in v1) | `features/inspector/components/alfa-sheet.tsx:45` | ABSENT | Not a regression |
| 61 | Lock screen click to unlock | `lock-screen/components/lock-screen.tsx:52`, `ios-lock-screen.tsx:84,119` | `shell/LockScreen.svelte:108` | Retained |
| 62 | Organization seat double-click opens the seat | `organization/components/organization-directory.tsx:114` | `organization/OrgChartCanvas.svelte:99` | Retained |

## Pointer-event coverage of the three named shells

Counted as `onpointer*` plus `ontouch*` plus `onwheel` plus `ondrag*` occurrences.

| Shell | v1 owner for the same surface | v2 handler count | What that means |
|---|---|---|---|
| `MissionControl.svelte` | `shells/window-overview.tsx` (React) | **0** | Correct. v1 had no pointer gesture here either, click and Escape only. Nothing regressed. v2 keeps click (`:75,128,170`) and Escape (`:41,66`). |
| `IosHomeScreen.svelte` | `mobile-home.tsx`, `mobile-home-parts.tsx`, `mobile-shell.tsx`, `home-indicator.tsx`, `mobile-switcher.tsx` (React) | **0** | This is the regression. v1 mounted 23 pointer handler sites across those five modules (3, 10, 3, 5, 2); the whole iOS shell now ships zero. Every gesture in rows 1 to 17 had to land here and none did. |
| `AppleSheet.svelte` | `responsive-dialog-shell.tsx:74` (vaul Drawer on mobile) | **0** | Drag-dismiss is gone. The grabber at `:96-98` is `aria-hidden` decoration with no handler, so the sheet advertises a drag it cannot perform. The component also has no consumers: `grep -rn AppleSheet frontend/` matches only its own files and `tests/apple-sheet.test.ts`. |

## What is really lost versus only relocated

Relocated, no behavioural gap beyond the gesture itself:

1. iOS home indicator quick swipe up: now the pill button (`IosHomeScreen.svelte:547`).
2. iOS Control Center: pull-down right half became the status bar button (`IosHomeScreen.svelte:338`).
3. iOS search: grid swipe-up became the search pill (`IosHomeScreen.svelte:459`).
4. Android quick settings: pull-down shade became the Shade button (`AndroidShell.svelte:218`).
5. Android recents close: swipe-up became the Close button (`AndroidShell.svelte:607-611`).
6. Desktop widget size and remove: right-click menu became buttons (`WidgetCard.svelte:46,50`).
7. Files context actions: long-press and right-click both became the per-entry menu button (`FilesEntryMenu.svelte:61`).
8. Files open: double-click became single click (touch parity, but desktop users lose the two-step select then open).
9. Desktop icon open: double-click became single click.

Partially relocated (the gesture is gone but each half has a control):

- iOS home indicator tap (row 1): the tap still exists as a button, but it now goes home instead of
  opening the app switcher, because there is no switcher.
- Reel clip drag (row 54): move and delete survive as buttons (`ReelTimeline.svelte:145-147`), trim
  survives as `ReelTrimHandle.svelte:74`, but dragging a clip on the track is gone.
- Reel timeline scrub (row 55): drag-scrub became click-scrub (`ReelTimeline.svelte:107`) plus a
  range input (`:92-99`).
- Workflows canvas (row 57): pan, node drag and port connect survive at
  `WorkflowGraphCanvas.svelte:120,140,150,155`; wheel and pinch zoom do not.

Counted as no regression:

- Row 15 (iOS notification sheet swipe-up): v1 had a comment about the affordance and a tap-to-close
  button, no swipe handler.
- Row 17 (iOS Control Center sheet side): v1's Sheet had no drag either.
- Row 20 (Android recents inner control): it existed only to stop the card's swipe.
- Row 60 (Alfa sheet grabber): explicitly not drag-dismissable in v1.

Actually lost, with no replacement path in v2. The 12 groups below cover all 26 lost rows; the row
numbers in parentheses are the table entries.

1. iOS app switcher as a surface (rows 3, 14). Tap-to-switcher, hold-to-switcher and swipe-up-close
   on cards all die with it. Neither `IosHomeScreen.svelte` nor any other v2 shell component renders
   a card switcher, and v2 ships no replacement for `useSwipeUpClose`.
2. iOS home indicator as a gesture surface (rows 4, 5). Horizontal app switching and the
   `setPointerCapture` guard that made it survive a Safari touch reclaim are both gone; the pill is a
   plain `onclick={goHome}` button.
3. iOS Notification Center entry (row 6) and the in-app top-strip split gesture (row 8). v2 iOS has
   no notification surface at all; Android's shade lists running windows only.
4. iOS home screen interaction model (rows 9, 10, 11, 13). Long-press quick actions, the icon
   right-click sheet, the home background menu and horizontal paging with page dots are all gone.
   v2 is one fixed page of 7 apps plus the App Library.
5. Drag-dismiss on every mobile dialog (row 16). v1's `ResponsiveDialog` root mounts 13 times, and
   each one rendered a vaul `Drawer` on mobile (`primitives/responsive-dialog-shell.tsx:74`), so all
   of them had swipe-down dismissal for free. v2 has no drag-dismiss anywhere.
6. Android hardware or browser Back closing shade, drawer, recents and app layer (row 21).
   `AndroidShell.svelte` has no `history` or `popstate` wiring; only the on-screen buttons work.
7. Desktop rubber-band selection (row 28) across both desktop shells.
8. Desktop icon repositioning (row 29) and per-icon right-click menu (row 31).
9. Desktop widget repositioning (row 32); resize and remove survive as buttons.
10. All three macOS hot corners (rows 36, 37, 38) and the F3 overview key on both desktop shells
    (row 39). Mission Control is now reachable only from the dock, taskbar and menu bar.
11. Files internal drag-move between folders (row 47). Only external upload drop remains.
12. Image editor mobile sheet grip (row 49), stage wheel and pinch zoom (row 50) and the selection
    overlay handles (row 52); the assistant mention list (row 58), which carried the pointerdown
    selection rule; and the dashboard chrome right-click menu (row 59).

## Limits of this verification

- Static analysis only. A handler present at a line does not prove the gesture survives a real
  touch stream, and `pointercancel` behaviour cannot be judged from source. Rows marked retained
  mean the handler and its guards are still there, not that the gesture was re-tested on a phone.
- The v1 tree read is the 2026-11-22 checkpoint named in the task. It is an ancestor of HEAD, so
  every v2 line cited exists at `865fde38` and `865fde38` is what was audited.
- The v1 svelte shell had no iOS or Android chrome at all, so "v1 owner" for the mobile rows is
  always a `frontend/slices/appshell/components/*` React module. Those files no longer exist on
  `main`, which is why the v2 side is often `ABSENT` rather than a moved line.
- Counts above are per affordance, not per handler call site. Several rows cite two or more lines
  because a gesture is spread across a mount point and its hook.
