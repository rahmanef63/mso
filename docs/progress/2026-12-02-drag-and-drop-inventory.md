# Drag-and-drop inventory: v1 slices vs v2 Svelte lib

Date: 2026-12-02
Branch: `t3/94993eb2` (isolated worktree)
Scope: inventory only. **No source file changed** by this pass.

Sources read:

- v1 (read-only archive): `/tmp/mso-v1-chk/frontend/slices`
- v2 (this worktree): `frontend/svelte/src/lib`

## Method

Two greps per tree, then a source read of every hit:

```sh
# v1
grep -rn "draggable\|onDragStart\|dragstart\|dragenter\|dragover\|dragend\|onDrop\|onPointerDown\|setPointerCapture" \
  --include=*.tsx --include=*.ts /tmp/mso-v1-chk/frontend/slices
# v2
grep -rn "draggable\|ondragstart\|dragstart\|dragenter\|dragover\|dragend\|ondrop\|onpointerdown\|setPointerCapture" \
  --include=*.svelte --include=*.ts frontend/svelte/src/lib
```

`draggable={false}` / `draggable="false"` on decorative images is not a drag surface and is
excluded. Rows below are surfaces a user can actually drag in at least one version.

Mechanism legend: **html5** = native `draggable` + DragEvent/DataTransfer;
**pointer** = PointerEvent + `setPointerCapture` / window listener (works on touch);
**konva** = Konva node drag (pointer-driven internally).

## Inventory

| Surface | v1 file:line | v2 file:line | Mechanism | Keyboard equivalent |
|---|---|---|---|---|
| Window move | `appshell/components/window.tsx:42`, `:113`, `:131` (bar) + `appshell/hooks/use-window-drag.ts:24` (`startDrag`) | `shell/WindowFrame.svelte:172` (`startTitlebarDrag`), `:441` (handler) | pointer, rAF-coalesced, snap-zone preview on both | No arrow-key window nudge in either version. v2 snap zones are reachable by keyboard through real buttons (options `WindowFrame.svelte:18`, markup `:525-532`); v1 exposes the same flyout (`appshell/components/snap-layouts.tsx`). |
| Window resize (side finding) | `appshell/components/window.tsx:153-156` (4 handles: l/r/b/br) | `shell/WindowFrame.svelte:587` (`RESIZE_HANDLES`, 8 dirs) | pointer | None in either. v2 is a scope gain, not a regression. |
| Dock | `appshell/components/dock.tsx:176` (pointer **magnification** only) | `shell/MacosDock.svelte:266` (pointer **magnification** only) | pointer hover magnify | No dock drag in **either** version; there is no dock reorder gesture to regress. Magnification has no keyboard path in either. |
| Desktop icons | `appshell/features/desktop-icons/desktop-icons.tsx:74` (`onPointerDown`), `:81` (`onPointerMove` → `moveIcons`), `:195` (marquee select) | **ABSENT** (`shell/DesktopIcons.svelte:31-50` is a static button grid; no pointer drag, no marquee, no persisted x/y) | pointer + `setPointerCapture` in v1 | v1: none (drag only; icons open via click/double-click, both keyboard-activatable `<button>`). v2: N/A. |
| Desktop widgets (side finding) | `appshell/features/widgets/components/desktop-widgets.tsx:49` / `:57` / `:61` (`setWidgetPos` on pointer-up) | **ABSENT** (`shell/DesktopWidgets.svelte:86` renders a fixed stack; `WidgetCard.svelte` has no pointer handlers) | pointer in v1 | v1: none. v2: size/remove are keyboard-reachable buttons. |
| File upload (external drop) | `files-manager/app.tsx:94-99` + `files-manager/hooks/use-window-drop.ts:20,29` + `files-manager/hooks/use-dnd.ts:52` | `files/FilesManager.svelte:137` (`ondragover`/`ondragleave`/`ondrop`) + `files/files-actions.ts:60` (`handleDragOver`), `:71` (`handleDrop`) | html5 (DataTransfer, directory-aware via `readDropEntries`) | Both have a real file input (`FilesUploadBar.svelte:46` `type="file"`), so upload is keyboard/screen-reader reachable. |
| File move (internal: entry → folder / sidebar / crumb / trash) | `files-manager/hooks/use-dnd.ts:21` (`onDragStart`, `dataTransfer` "move") + targets at `components/file-item.tsx:107,110,173`, `file-view.tsx:89,92`, `files-sidebar.tsx:75,95` (trash), `file-crumbs.tsx:99` | **ABSENT** (no `draggable` on any entry; `files/files-actions.ts` exposes only `handleBatchTransfer(mode, dest)` behind a "destination path" text field, `files/FilesOpsPanel.svelte:140`) | html5 in v1 | v1: none (drag only). v2 replacement path is keyboard-capable: select entries → batch transfer with a typed destination path. |
| File reorder (drag to sort) | **ABSENT** (v1 sorts by toolbar menu only, `files-manager/components/files-toolbar.tsx:68`) | **ABSENT** (`files/FilesSortBar.svelte:84-85` sort select) | - | Native sort controls in both. No regression. |
| Layer reorder (image editor) | `image-editor/components/panels/layers-panel.tsx:58` (`draggable`), `:59` (`onDragStart`), `:61` (`onDrop` → `ed.reorder`) | **ABSENT as drag**; explicit buttons at `creative/ImageEditorLayers.svelte:91-107` ("Move up"/"Move down" → `image-editor-controller.svelte.ts:170-171` `reorderLayer`) | html5 in v1 | v1: none for drag, but `image-editor/commands/layer.commands.ts:67` exposes raise/lower/front/back as commands (no keybinding found). v2: yes, real focusable buttons with `aria-label`. |
| Clip reorder / clip move (reel) | `reel-editor/components/timeline.tsx:186` (`onDragStart={onClipDrag}`) + `reel-editor/components/clip-block.tsx:36` (pointer) + `reel-editor/lib/use-clip-drag.ts:13` (move / resize / trim-in, cross-lane, snapping; `clip.start` is free) | **ABSENT as drag.** Order only: `creative/ReelTimeline.svelte:145-146` (`<` / `>` with `aria-label` → `onReorderClip`). Trim survives via `creative/ReelTrimHandle.svelte:29` (pointer) and `:57` (ArrowLeft/ArrowRight, 0.5s step). v2 clips have no independent start; it is the cumulative sum (`creative/creative-state.ts:162-169`). | pointer in v1 | v1 clip drag: none. v2 order buttons: yes. v2 trim: yes (arrows) and numeric trim fields (`creative/ReelInspectorBin.svelte:83,87`). Clip placement off-sequence: not possible in v2. |
| Timeline scrub | `reel-editor/components/timeline.tsx:76` (`beginScrub`), `:137` (ruler), `:163` (lane) — pointer drag with rAF, click-or-drag | `creative/ReelTimeline.svelte:91-100` (`<input type="range">`) + `:107` ruler click (`scrubFromClick`) | pointer drag in v1; native range + click in v2 | v2: yes (native range input is fully keyboard operable). v1: none. Drag-scrub is the regression; keyboard access actually improved. |
| Crop handle (image editor) | `image-editor/components/stage/crop-overlay.tsx:35` (`setPointerCapture`), `:63-67` (move + nw/ne/sw/se) | `creative/ImageEditorCropOverlay.svelte:31` (`startCropDrag`), `:70-75` (move + 4 handles) | pointer + capture in both | None in **either** version. Note: v2 handles are `<button type="button" aria-label="Resize top left">` and therefore focusable, but carry no `onkeydown`, so they are focusable with no keyboard action. |
| Selection handle (side finding) | `image-editor/components/stage/selection-overlay.tsx:69-73` (move + 4 corners) | **ABSENT as a resize-handle overlay** (v2 `ImageEditorStage.svelte:119` `handleCanvasDown` drags the hit layer directly; no corner handles) | pointer | None in either. |
| Layer move on canvas | `image-editor/components/stage/layer-node.tsx:88` (`draggable: tool === "move"`) via Konva transformer, `editor-stage.tsx:143` (paint-layer move handle) | `creative/ImageEditorStage.svelte:119` (`handleCanvasDown` → `dragLayer`), `:163` (`handleCanvasMove`), `:179` (commit) | konva in v1; pointer in v2 | None in either (no arrow-key nudge, no offset fields). |
| Canvas pan (image editor, side finding) | `image-editor/components/stage/editor-stage.tsx:106` (`draggable={panMode}` on doc layer) | **ABSENT as drag** (`creative/ImageEditorStage.svelte` has only `zoomMode` presets; no pan gesture) | konva drag in v1 | None in either. |
| Crop/selection overlay on mobile (side finding) | `image-editor/components/mobile-shell.tsx:38` (sheet grip drag, `setPointerCapture`) | **ABSENT** (no mobile sheet shell under `creative/`, no grip handler) | pointer in v1 | None in v1. |
| Workflow node move | `workflows/components/workflow-canvas.tsx:150` (`onNodesChange`), rendering `components/shared/graph-canvas.tsx:119` `<ReactFlow>` (`@xyflow/react` 12.12.1, `nodesFocusable`/`disableKeyboardA11y` untouched) | `workflows/WorkflowGraphCanvas.svelte:67` (`startDragNode`), `:140` (node `<g>` `onpointerdown`) | library (xyflow internal pointer/konva-free) in v1; pointer + `setPointerCapture` in v2 | v1: inherits xyflow keyboard a11y defaults (node focus + arrow-key move); *inference, library defaults not re-read here*. v2: node is `tabindex="0"` but `onkeydown` only selects/deletes (`:81` `onKeyActivate`) — arrows do nothing, so node move has no keyboard path. |
| Workflow canvas pan (side finding) | same `ReactFlow` (`panOnDrag={mode === "pan" ? true : [1, 2]}`) | `workflows/WorkflowGraphCanvas.svelte:61` (`startPan`), `:120` (pan `<rect>` with `tabindex` + key activation for *clear selection* only) | pointer | v1: xyflow defaults. v2: pan has no keyboard path. |
| Memory graph node move | **ABSENT** (v1 `memory-graph/components/graph-canvas.tsx:56` pans the viewport only; nodes are click/Enter targets, `:87-91`) | `memory-graph/MemoryGraphCanvas.svelte:184` (node `onpointerdown` → `dragging`), `:133` (`onpointermove` applies `dragOffsets`) | pointer | Node move: none in either. v2 added arrow-key **pan** (`:82-90`) which v1 also had (`:55`). |
| Memory graph pan | `memory-graph/components/graph-canvas.tsx:56` (`setPointerCapture`) | `memory-graph/MemoryGraphCanvas.svelte:128` | pointer + capture | Both: arrow keys pan (v1 `:55`, v2 `:82`). |
| Image picker upload drop (side finding) | `image-picker/components/image-picker/upload-tab.tsx:51` (`onDrop` → first file) | **ABSENT** (`media/ImagePickerPanel.svelte` has no `ondrop`; the only `ondrop` in v2 `lib` is `files/FilesManager.svelte:137`) | html5 in v1 | v1: no keyboard drop path, but a file input exists. v2: file input only. |
| Mobile sheet grip / swipe gestures (side finding) | `appshell/components/home-indicator.tsx:22`, `appshell/components/mobile-home-parts.tsx:109` (swipe), `files-manager/hooks/use-long-press.ts:39`, `appshell/hooks/use-swipe-close.ts:14`, `image-editor/components/mobile-shell.tsx:38` | **ABSENT** (no swipe/grip/long-press pointer handlers under `shell/`; `IosHomeScreen.svelte` / `AndroidShell.svelte` only bind `onkeydown`) | pointer in v1 | None in v1 (gesture only); v2 keyboard handlers are Escape-driven menu dismissal. |

## Out of scope for the requested surface list

Pointer-drag widgets that exist in v2 but are not window/dock/icon/file/layer/clip/crop/workflow/
memory surfaces, recorded so they are not mistaken for oversights:
`shell/AppleSlider.svelte:78` drives a real `<input type="range">` (`:150`) so it is pointer
draggable and keyboard operable. `shell/ControlCenter.svelte:237` is a `role="slider"` div with its
own `onkeydown` handler (`:433`), same pairing by a different route. Both are the reference pattern
the drag surfaces above lack: pointer drag with a keyboard path on the same control.

## Regressions missed by the first pass

Ordered by user-visible impact. Each is a v1 gesture with no v2 equivalent and, in most cases,
no keyboard replacement either.

1. **Desktop icon drag and rubber-band marquee are gone.** v1 persisted icon x/y
   (`desktop-icons/store.ts:73` `moveIcons`) and selected by rectangle
   (`desktop-icons.tsx:195`). v2 `shell/DesktopIcons.svelte` is a CSS grid with no positions at
   all, so this cannot be restored by adding handlers alone: the data model no longer stores a
   position. Layout choice, not lost code.
2. **Desktop widget drag is gone.** v1 saved a per-widget position on pointer-up. v2 renders a
   fixed vertical stack. Same data-model note as (1): `shell/widget-registry.ts` has no position
   field.
3. **Files: internal drag-to-move vanished, including drag-to-Trash.** v1 could drop a selection
   onto a folder row, sidebar favourite, breadcrumb, or trash (`files-sidebar.tsx:95`). v2 keeps
   only external upload-drop; moves now require the batch-transfer panel with a typed
   destination path. Drag-to-Trash has no replacement at all.
4. **Reel: clip move in time is gone, structurally.** v1 stored `clip.start` and let a drag place
   a clip at any frame (`reel-editor/lib/use-clip-drag.ts`). v2 has no start field on a timeline
   clip: position is the running sum of preceding durations (`creative/creative-state.ts:162-169`,
   `creative/reel-ops.ts:159-171`). So reordering and trimming still move a clip in time, but a
   clip cannot be detached from the sequence. Restoring drag would need a data-model change, not
   just a handler. Worth a deliberate decision rather than a silent gap.
5. **Timeline drag-scrub replaced by click + range input.** Keyboard access improved; continuous
   drag-scrub did not survive.
6. **Layer reorder lost its drag affordance** in the image editor. Keyboard/button parity exists,
   so this is an efficiency regression only.
7. **Image editor: canvas pan drag is gone** (`panMode` in v1, `zoomMode` presets only in v2),
   and the **selection corner handles** were dropped in favour of direct layer drag.
8. **Image editor mobile sheet grip drag is gone**; no mobile editor shell exists under
   `creative/`.
9. **Image picker lost drop-to-upload** (`upload-tab.tsx:51` → nothing in v2).
10. **Focusable-but-inert controls** (accessibility regression introduced by v2): crop handles are
    real `<button>`s with `aria-label` and no key handler, so a keyboard user can tab to them and
    then nothing happens. Same shape as v1 (spans, not focusable), but the v2 markup advertises
    interactivity it does not provide.

Genuine gains, recorded so the list is not read as one-way loss: v2 added memory-graph node
drag, 8-direction window resize, keyboard clip trim, keyboard timeline scrub, keyboard layer
reorder, and a `role="application"` + arrow-key pan model on both graph canvases.

## Limits of this inventory

- Line numbers are from the trees as read today; v2 is worktree HEAD, not `main`.
- v1 is an archive slice, so any component outside `frontend/slices` (for example
  `components/shared/graph-canvas.tsx`, which v1 workflows import) was read from
  `/tmp/mso-v1-chk/components/shared/` and is cited with that path.
- The xyflow keyboard claim (row "Workflow node move") rests on library defaults with
  `disableKeyboardA11y` unset. `node_modules` is not present in `/tmp/mso-v1-chk`, so that
  default was **not** executed or re-read from source. Treat as inference.
- No gesture was executed in a browser. Every cell is a source read. Runtime behaviour on touch
  (especially "pointer capture lost on scroll" cases) is unverified.
- "Keyboard equivalent" means a real key handler or a native focusable control exists in source;
  it does not mean the path was driven.
