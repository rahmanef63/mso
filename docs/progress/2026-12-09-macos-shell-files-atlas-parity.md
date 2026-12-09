# macOS Liquid Glass shell parity and Atlas file workspace upgrade

## Problem

Side-by-side visual inspection of MSO against `apple-os-shell` (`apple-os-shell-3dmk.vercel.app`) and `neondeex/atlas-filemanager` surfaced several high-impact visual and workflow regressions:

- **Opaque macOS windows blocked Liquid Glass vibrancy:** `.win-frame[data-chrome="macos"]` painted solid `var(--bg)` behind `.win-bar` and `.files-body.has-sidebar`, preventing `backdrop-filter` from blurring the Aurora wallpaper and making Finder look like a flat opaque dark box with two stacked header bars.
- **Finder List View lacked column structure and showed permanent checkboxes:** `FilesListView.svelte` rendered an always-visible checkbox column and no column header bar (`Name`, `Date Modified`, `Size`, `Kind`), unlike `apple-os-shell`'s clean 4-column Finder table.
- **Footer collision:** `details.finder-overflow` (`View` button) used `position: absolute; right: 92px; bottom: 4px`, directly overlapping `174 items 145.5 GiB / 1006.9 GiB` in the Finder status bar.
- **Sidebar and toolbar clutter:** `Favourites` appended a duplicate parent folder link, desktop widget cards displayed permanent `S M L x` edit chrome on an opaque card surface, and Finder toolbar icons duplicated `↑` for both parent navigation and file upload.
- **Missing Atlas power features:** Expandable inline Tree view, `Ctrl+Shift+P` Files Command Palette, horizontal/vertical split orientation toggle, sidebar pinned Bookmarks, interactive sidebar Dropzone drop target, and Folder Storage Analyzer were not yet implemented.

## Change

- **macOS Liquid Glass shell parity (`WindowFrame.svelte`, `WidgetCard.css`, `MacosMenuBar.svelte`):**
  - Made macOS `.win-frame` transparent with solid `var(--bg)` scoped to `.win-body` (excluding Finder's translucent glass sidebar), with full `:root[data-reduce-glass="true"]` solid fallback.
  - Tightened macOS window titlebar (`44px`, seamless `36px` merge on Finder), quieted the pin button at rest, aligned menu bar to `28px`, and upgraded desktop widget cards to translucent Liquid Glass with hover/focus-revealed edit chrome.
- **Apple-OS-Shell Finder minimum visual parity (`FilesListView.svelte`, `FilesChromeHeader.svelte`, `FilesChromeParts.svelte`, `FilesSortBar.svelte`, `files-atlas.css`):**
  - Rebuilt Finder List View as an inset rounded 4-column table (`Name`, `Date Modified`, `Size`, `Kind`) with clickable sort headers, hover/selection-revealed checkboxes, right-click entry menus, and full-row `#0a84ff` selection.
  - Moved the Finder `View` sort/dotfiles popover into `.footer-meta` as an inline flex child so status counts and disk usage never collide.
  - Deduplicated sidebar `Favourites`, removed the duplicate parent row in Finder, restored translucent glass sidebar vibrancy, gave `+` New Folder macOS system-blue tint, and replaced duplicate toolbar icons with distinct glyphs (Upload tray, Eye Quick Look, Tree view, Bookmark star, Storage Analyzer, Command Palette).
- **Atlas file manager features (`FilesTreeView.svelte`, `FilesCommandPalette.svelte`, `FilesStorageAnalyzer.svelte`, `FilesSplitPane.svelte`, `files-bookmarks.ts`, `files-commands.ts`, `files-storage-breakdown.ts`):**
  - Added expandable inline **Tree View** (`FilesTreeView.svelte`) with lazy `/api/v1/fs/list` expansion and `AbortController` cleanup.
  - Added searchable **Files Command Palette** (`Ctrl+Shift+P`) covering views, workspace, navigation, and actions.
  - Added **Pinned Folder Bookmarks** (`★` toolbar button + sidebar `Bookmarks` group + Quick Jump integration) in exact-window state.
  - Added **Horizontal & Vertical Split Pane** (`Ctrl+Shift+S` / `Ctrl+Alt+S`) with Finder iconography and per-pane Icons/List toggle.
  - Added **Sidebar Dropzone** drag-and-drop parking target and **Storage Analyzer** overlay using real entry byte sizes and `/api/v1/fs/usage`.

## Verification

- Unit tests & typecheck: `frontend/svelte/tests/files-atlas-parity.test.ts` plus full `frontend/svelte` suite (`809/809` pass), `svelte-check` (`0` errors, `0` warnings), and `bun run build` static output.
- Static gates: `check-contrast.mjs` (`0` light / `0` dark fails), `check-architecture.mjs` (`filesOver220: 46/47`, `0` cycles), `check-features.mjs` (`0` confirm, `1/2` rawLocalStorage), `check-docs.mjs`.
- Browser visual QA: Verified Desktop Light/Dark, Files List/Grid/Tree/Split (side-by-side & stacked), Bookmarks, Command Palette, and Storage Analyzer against `apple-os-shell-3dmk.vercel.app` at `1440x900`.

## Limits

- The live production cockpit instance runs a separate host deployment (`data-build-sha="9734a33233fd"`) and requires a deploy/update after this branch merges to `main`.
- `apple-os-shell` source repository is private and not attached to this project; visual parity was audited against its live deployment `https://apple-os-shell-3dmk.vercel.app/` and user-attached screenshots.
