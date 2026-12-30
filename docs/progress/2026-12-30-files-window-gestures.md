# Files window gestures and mobile layout

The Files toolbar belongs to the same window as its content. On desktop, a
visible current folder can lend a grab area to the existing frame. A press on
a button, a form or a popover stays in that control. The frame owns focus,
capture, move, resize, maximize, snapping and cancellation. No new global
pointer listener or app-specific window store is needed.

The existing file drop action owns both the upload hint and the final target.
The hint floats opposite the pointer. It cannot receive a drop or move the
row under the pointer. Internal moves, copy modifiers, the shelf and uploads
continue to use their own domain operations. The hint lasts only for the
current drag. No preference, permission or API contract changed.

The Files modal no longer inherits panel margins. On a Mac and tablet it is
centered. On a phone it follows the bottom safe area. A tall iPhone gets a
persistent search field and short screens keep compact search. The same input
retains the filter when the shell width changes.

The bottom scroll inset uses the shell's resize area. In a 58-row folder,
the Mac resize grip previously intercepted the last five pixels. Finder
labels and row heights now follow the shared text scale. At 200% the label
and row measured 26 and 40 CSS pixels, up from 13 and 20 at default scale.

## Regression checks

- Open Files and Devices from their routes. Move the visible title, cancel
  with Escape, double-click to zoom and restore, and try menus and inputs.
- Select two rows, drag them onto a folder, then try an external file. Verify
  the displayed folder agrees with the single intercepted upload destination.
- Open New folder with the keyboard. Check focus, validation, permission
  failure, retry and focus restoration. Check the last row after scrolling.
- Verify the windowed Mac and Windows shells, stacked Dashboard, and mobile
  iOS and Android presentations with a synthetic backend.

The measured platform geometry came from private FigCraft reference files.
No artwork, font files or template content were imported into the app.
