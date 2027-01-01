import { tick } from "svelte";
import { getWinState, setWinState } from "../shell/window-feature-state.ts";
import type { FilesViewMode } from "./files-view-modes.ts";
import type { FsEntryMeta } from "./files-api.ts";
import type { FilesState } from "./files-controller-types.ts";
import { normalizeShelfItems, type ShelfItem } from "./files-shelf.ts";
import { createUndoStack, normalizeUndoStack, type FilesUndoStack } from "./files-undo.ts";
import { createWorkspaceState, normalizeWorkspaceState, setActivePane, tabLabel, type FilesWorkspaceState } from "./files-workspace-state.ts";
import { focusEntryRow } from "./files-entry-focus.ts";
import { joinFsPath } from "./files-path-utils.ts";
import { normalizeBookmarks, type FolderBookmark } from "./files-bookmarks.ts";
import {
  isEditableTarget,
  matchFilesShortcut,
  type QuickJumpCandidate,
} from "./files-shortcuts.ts";

export type AtlasUiBag = {
  workspace: FilesWorkspaceState;
  shelfItems: ShelfItem[];
  shelfOpen: boolean;
  bookmarks: FolderBookmark[];
  opsOpen: boolean;
  storageOpen: boolean;
  commandPaletteOpen: boolean;
  undoStack: FilesUndoStack;
  batchRenameOpen: boolean;
  quickJumpOpen: boolean;
  splitRefreshSeq: number;
};

export function createInitialAtlasUi(path = "~", mode: FilesViewMode = "list"): AtlasUiBag {
  return {
    workspace: createWorkspaceState(path, mode),
    shelfItems: [],
    shelfOpen: false,
    bookmarks: [],
    opsOpen: false,
    storageOpen: false,
    commandPaletteOpen: false,
    undoStack: createUndoStack(),
    batchRenameOpen: false,
    quickJumpOpen: false,
    splitRefreshSeq: 0,
  };
}

export function hydrateAtlasUi(ui: AtlasUiBag, winId: string | undefined, path: string, mode: FilesViewMode): void {
  ui.workspace = normalizeWorkspaceState(getWinState(winId, "files.workspace", null), path, mode);
  ui.shelfItems = normalizeShelfItems(getWinState(winId, "files.shelf", []));
  ui.bookmarks = normalizeBookmarks(getWinState(winId, "files.bookmarks", []));
  ui.undoStack = normalizeUndoStack(getWinState(winId, "files.undo", null));
}

export function persistAtlasUi(ui: AtlasUiBag, winId: string | undefined): void {
  setWinState(winId, "files.workspace", ui.workspace);
  setWinState(winId, "files.shelf", ui.shelfItems);
  setWinState(winId, "files.bookmarks", ui.bookmarks);
  setWinState(winId, "files.undo", ui.undoStack);
}

export function buildQuickJumpCandidates(
  view: FilesState,
  workspace: FilesWorkspaceState,
  bookmarks: readonly FolderBookmark[] = [],
): QuickJumpCandidate[] {
  const out: QuickJumpCandidate[] = [];
  for (const bm of bookmarks) {
    out.push({ label: bm.label, path: bm.path, source: "favorite" });
  }
  if (view.kind === "ready") {
    for (const entry of view.entries) {
      if (entry.kind === "dir") {
        out.push({ label: entry.name, path: joinFsPath(view.path, entry.name), source: "folder" });
      }
    }
    for (const root of view.roots) {
      out.push({ label: root.label, path: root.path, source: "favorite" });
    }
  }
  for (const tab of workspace.tabs) {
    out.push({ label: tabLabel(tab.path), path: tab.path, source: "tab" });
    for (const histPath of tab.history) {
      out.push({ label: tabLabel(histPath), path: histPath, source: "history" });
    }
  }
  return out;
}

export type KeyHandlerCtx = {
  readonly view: FilesState;
  readonly filteredEntries: readonly FsEntryMeta[];
  readonly visibleSelection: ReadonlySet<string>;
  selectedName: string | null;
  selectedNames: ReadonlySet<string>;
  readonly ui: AtlasUiBag;
  readonly headerApi: { focusAddressBar: () => void; focusFilterInput: () => void } | undefined;
  goParent: () => void;
  goHistory: (delta: -1 | 1) => void;
  openNewTab: () => void;
  closeActiveTab: () => void;
  reopenTab: () => void;
  toggleSplit: (direction?: "horizontal" | "vertical") => void;
  toggleHidden?: () => void;
  runUndoOrRedo: (dir: "undo" | "redo") => void;
  closePreview: () => void;
  toggleQuickLook: () => void;
  startRename: (name: string) => void;
  handleActivateEntry: (entry: FsEntryMeta) => void;
};

export function dispatchFilesKeydown(event: KeyboardEvent, ctx: KeyHandlerCtx): void {
  if (event.defaultPrevented) return;
  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a" && !event.shiftKey && !event.altKey
      && event.target instanceof Element && event.target.closest(".is-finder .primary-directory") && !isEditableTarget(event.target)) {
    event.preventDefault();
    ctx.selectedNames = new Set(ctx.filteredEntries.map(entry => entry.name));
    ctx.selectedName = ctx.filteredEntries[0]?.name ?? null;
    return;
  }
  if (event.target instanceof Element && event.target.closest("button, a") && (event.key === "Enter" || event.key === " ")) return;
  const action = matchFilesShortcut({
    key: event.key,
    ctrlKey: event.ctrlKey,
    metaKey: event.metaKey,
    altKey: event.altKey,
    shiftKey: event.shiftKey,
    inEditable: isEditableTarget(event.target),
  });
  if (!action) return;

  if (action === "escape") {
    if (ctx.ui.commandPaletteOpen) { ctx.ui.commandPaletteOpen = false; event.preventDefault(); return; }
    if (ctx.ui.quickJumpOpen) { ctx.ui.quickJumpOpen = false; event.preventDefault(); return; }
    if (ctx.ui.batchRenameOpen) { ctx.ui.batchRenameOpen = false; event.preventDefault(); return; }
    if (ctx.ui.storageOpen) { ctx.ui.storageOpen = false; event.preventDefault(); return; }
    if (ctx.view.kind === "ready" && ctx.view.preview.kind !== "idle") {
      ctx.closePreview();
      event.preventDefault();
      return;
    }
    if (ctx.visibleSelection.size > 0) {
      ctx.selectedNames = new Set();
      ctx.selectedName = null;
      event.preventDefault();
    }
    return;
  }

  event.preventDefault();
  if (action === "back") ctx.goHistory(-1);
  else if (action === "forward") ctx.goHistory(1);
  else if (action === "parent") ctx.goParent();
  else if (action === "commandPalette") ctx.ui.commandPaletteOpen = !ctx.ui.commandPaletteOpen;
  else if (action === "quickJump") ctx.ui.quickJumpOpen = !ctx.ui.quickJumpOpen;
  else if (action === "focusAddress") ctx.headerApi?.focusAddressBar();
  else if (action === "focusFilter") ctx.headerApi?.focusFilterInput();
  else if (action === "newTab") ctx.openNewTab();
  else if (action === "closeTab") ctx.closeActiveTab();
  else if (action === "reopenTab") ctx.reopenTab();
  else if (action === "toggleSplit") ctx.toggleSplit("horizontal");
  else if (action === "toggleSplitVertical") ctx.toggleSplit("vertical");
  else if (action === "toggleHidden") ctx.toggleHidden?.();
  else if (action === "switchPane" && ctx.ui.workspace.splitOpen) {
    const shell = event.currentTarget;
    const side = ctx.ui.workspace.activePane === "primary" ? "secondary" : "primary";
    ctx.ui.workspace = setActivePane(ctx.ui.workspace, side);
    if (shell instanceof HTMLElement) void tick().then(() => {
      const pane = shell.querySelector<HTMLElement>(side === "primary" ? ".primary-directory" : ".split-pane");
      (pane?.querySelector<HTMLElement>("[data-entry-open]") ?? pane ?? shell).focus();
    });
  } else if (action === "undo") ctx.runUndoOrRedo("undo");
  else if (action === "redo") ctx.runUndoOrRedo("redo");
  else if (action === "quickLook") ctx.toggleQuickLook();
  else if (action === "renameOrBatch") {
    if (ctx.visibleSelection.size >= 2) ctx.ui.batchRenameOpen = true;
    else if (ctx.selectedName) ctx.startRename(ctx.selectedName);
  } else if (action === "cursorDown" || action === "cursorUp") {
    const list = ctx.filteredEntries;
    if (list.length === 0) return;
    // Start from the focused row, so Tab then an arrow key moves from where the user is.
    const start = (event.target as HTMLElement | null)?.dataset?.entryOpen ?? ctx.selectedName;
    const curIdx = list.findIndex((e) => e.name === start);
    const nextIdx = action === "cursorDown"
      ? (curIdx < 0 ? 0 : Math.min(list.length - 1, curIdx + 1))
      : (curIdx <= 0 ? 0 : curIdx - 1);
    ctx.selectedName = list[nextIdx].name;
    ctx.selectedNames = new Set([list[nextIdx].name]);
    void focusEntryRow(event, list[nextIdx].name);
  } else if (action === "activateSelected") {
    const entry = ctx.filteredEntries.find((e) => e.name === ctx.selectedName);
    if (entry) ctx.handleActivateEntry(entry);
  }
}
