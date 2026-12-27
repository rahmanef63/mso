# Device lists, settings search and file previews

- Devices uses a 240 px desktop rail, a 320 px tablet rail and grouped phone rows. The layout preserves the device name, identity, role and search controls.
- Settings search results follow the tablet and phone list spacing. Keyboard traversal keeps using the existing form and model selection.
- Files uses one preview component for the list and grid. List rows request small thumbnails and fall back to the file icon. Only the grid retains its existing full image fallback.
- Desktop action menus share menu sizing with the workspace. Touch actions retain the existing handlers and use MSO glyphs.

Browser checks cover the three device layouts, file actions and keyboard search. The offline review exercises synthetic records. It does not certify native device rendering, hardware keyboards, Gallery, Columns or Tree.
