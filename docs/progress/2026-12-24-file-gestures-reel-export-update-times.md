# File gestures, video export, and update times

From an owner report after comparing the Svelte UI with the pre-Svelte frontend
(tag `archive/2026-11-14/pre-svelte-integration-32878c4d`).

| Problem | Change |
|---|---|
| One click opened a file or folder | With a mouse, a click selects and a double click opens, in all four Files views and Split View. Touch still opens on a tap; Enter and Space still open |
| Files could not be dragged | Drag the selection onto a folder, tab, crumb or sidebar place to move it (Ctrl or Alt copies). Files from the computer upload into the folder they are dropped on |
| No drag-box selection in Files | Drag on empty space, or beside a name, to select. Shift or Ctrl adds; Escape puts the old selection back |
| Host files could not be dropped on other apps | Terminal inserts quoted paths, Code Editor opens tabs, Media Viewer and Image Editor open the file, Media Studio and Reel Editor add clips, Assistant inserts paths |
| Software Update showed no times | It shows when this host was last updated and when the running and the latest version were released |
| Reel Editor could not export a video | **Export video** records the timeline with its audio, as V1 did. The project now survives a reload |
| Image Editor closed without a warning | The window asks once when there are edits newer than the last open or export |
| Control Center on Windows opened far from its button; four icons had no label | It opens above the taskbar, and every icon has a label |
| Code Editor drew a music note for every file | A document icon |

## Decisions
- `shell/pick-gesture.ts`, `shell/marquee-select.ts` and `shell/file-drag.ts` own the gestures. New lists
  should use them instead of writing their own click counting.
- The install time is the modification time of `frontend/svelte/build/build-meta.json`, the last file the
  updater writes. No new state file, and it is right for updates made before this change. The release time is
  the commit time of the target, because `main` is what the updater installs.
- The batch bar appears half a second after a selection and sits under the list. Above the list it moved the
  rows between the two clicks of a double click.
- Dropping never runs anything: Terminal only types the path, and names with control characters are left out.
- The export runs in real time in the browser (`MediaRecorder`), so the tab must stay visible; hiding it pauses
  the take. It writes WebM, or MP4 where the browser records only that. A stock image from a site without
  CORS stops the export with a message instead of leaving a hole.

## Still behind V1
Image Editor: masks, adjustment layers, layer styles, background removal, AI commands, project files.
Reel Editor: keyframes, more than one video track, per-clip audio and speed, colour sliders, AI edits.

Guards: `frontend/svelte/tests/files-gestures.browser.mjs`, `pick-and-drag.test.ts`,
`creative-reel-export.test.ts`, `creative-reel-editor.browser.mjs`, `lib/host/self-update-status.test.ts`.
Chromium only; not checked in Safari or Firefox.

## Image Editor: pictures as layers, resize on the canvas

- **Add as layer** puts a second image on top of the current picture. A file dropped on the editor does
  the same once there is something to lose; on an untouched blank canvas it still opens.
- Selected text, shapes and added pictures get four corner grips. Photos and text keep their
  proportions, shapes are free, Shift swaps the two for photos and shapes. Arrow keys work on a grip.
- The opened photo (bottom layer, exactly canvas sized) has no grips and cannot be dragged, so a stray
  drag does not shift the whole picture.
- The selection frame is a DOM overlay now, not paint on the canvas. Drawing layers still have no box.
- The crop grips were stretched by the global button height; both kinds are now square.
