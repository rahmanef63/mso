import type { FsEntryMeta } from "./files-api.ts";
import type { FilesState } from "./files-controller-types.ts";
import type { createFilesController } from "./files-controller-impl.ts";
import type { FilesViewMode } from "./files-view-modes.ts";
import { batchTransferFsEntries } from "./files-batch-api.ts";
import { buildSafeRenameSteps, type BatchRenameRow } from "./files-batch-rename.ts";
import { executeBatchRename, executeShelfTransfer, executeUndoEntry } from "./files-atlas-ops.ts";
import { buildQuickJumpCandidates, dispatchFilesKeydown, type AtlasUiBag } from "./files-atlas-keys.ts";
import { refusal, withoutReplacing } from "./files-no-replace.ts";
import { joinFsPath } from "./files-path-utils.ts";
import { addShelfItems, removeShelfItem } from "./files-shelf.ts";
import { invertUndoEntry, popRedo, popUndo, pushUndoEntry, type FilesUndoEntry } from "./files-undo.ts";
import { removeBookmark, toggleBookmark } from "./files-bookmarks.ts";
import {
  closeTab, getActiveTab, openTab, reopenClosedTab, selectTab,
  setSplitPath, setTabViewMode, stepTabHistory, toggleSplitPane, type SplitDirection,
} from "./files-workspace-state.ts";

export { buildQuickJumpCandidates, type AtlasUiBag };
type FilesController = ReturnType<typeof createFilesController>;

export type AtlasActionsDeps = {
  readonly view: FilesState;
  readonly filteredEntries: readonly FsEntryMeta[];
  readonly visibleSelection: ReadonlySet<string>;
  selectedName: string | null;
  selectedNames: ReadonlySet<string>;
  readonly ui: AtlasUiBag;
  viewMode: FilesViewMode;
  readonly controller: FilesController | undefined;
  readonly headerApi: { focusAddressBar: () => void; focusFilterInput: () => void } | undefined;
  navigateTo: (path: string) => void;
  closePreview: () => void;
  toggleQuickLook: () => void;
  draftHeld?: () => boolean;
  goParent?: () => void;
  toggleHidden?: () => void;
  startRename: (name: string) => void;
  handleActivateEntry: (entry: FsEntryMeta) => void;
  setMode: (mode: FilesViewMode) => void;
};

export function createAtlasActions(deps: AtlasActionsDeps) {
  const ui = deps.ui;
  let suppressHistoryRecord = false;

  const shouldSuppressHistory = (): boolean => {
    if (!suppressHistoryRecord) return false;
    suppressHistoryRecord = false;
    return true;
  };
  const pushUndo = (entry: FilesUndoEntry): void => { ui.undoStack = pushUndoEntry(ui.undoStack, entry); };
  const navWithoutHistory = (path: string, mode?: FilesViewMode): void => {
    if (mode) deps.setMode(mode);
    suppressHistoryRecord = true;
    deps.navigateTo(path);
  };

  function openNewTab(): void {
    const curPath = deps.view.kind === "ready" ? deps.view.path : getActiveTab(ui.workspace).path;
    ui.workspace = openTab(ui.workspace, curPath, deps.viewMode);
  }
  function switchTab(tabId: string): void {
    if (tabId === ui.workspace.activeTabId || deps.draftHeld?.()) return;
    ui.workspace = selectTab(ui.workspace, tabId);
    const active = getActiveTab(ui.workspace);
    navWithoutHistory(active.path, active.viewMode);
  }
  function closeTabById(tabId: string): void {
    if (ui.workspace.tabs.length <= 1 || (tabId === ui.workspace.activeTabId && deps.draftHeld?.())) return;
    const prevActive = ui.workspace.activeTabId;
    ui.workspace = closeTab(ui.workspace, tabId);
    if (prevActive !== ui.workspace.activeTabId) {
      const next = getActiveTab(ui.workspace);
      navWithoutHistory(next.path, next.viewMode);
    }
  }
  function reopenTab(): void {
    if (deps.draftHeld?.()) return;
    const before = ui.workspace.tabs.length;
    ui.workspace = reopenClosedTab(ui.workspace);
    if (ui.workspace.tabs.length > before) {
      const active = getActiveTab(ui.workspace);
      navWithoutHistory(active.path, active.viewMode);
    }
  }
  function goHistory(delta: -1 | 1): void {
    if (deps.draftHeld?.()) return;
    const stepped = stepTabHistory(ui.workspace, ui.workspace.activeTabId, delta);
    if (!stepped.targetPath) return;
    ui.workspace = stepped.workspace;
    navWithoutHistory(stepped.targetPath);
  }
  function setModeAndTab(mode: FilesViewMode): void {
    deps.setMode(mode);
    ui.workspace = setTabViewMode(ui.workspace, ui.workspace.activeTabId, mode);
  }
  function toggleSplit(direction?: SplitDirection): void {
    ui.workspace = toggleSplitPane(ui.workspace, deps.view.kind === "ready" ? deps.view.path : "~", direction);
  }
  function toggleBookmarkCurrent(): void {
    if (deps.view.kind !== "ready") return;
    const before = ui.bookmarks.length;
    ui.bookmarks = toggleBookmark(ui.bookmarks, deps.view.path);
    deps.controller?.setNotice(ui.bookmarks.length > before ? "Pinned folder to Bookmarks." : "Removed folder from Bookmarks.");
  }
  function parkEntries(dirPath: string, entries: readonly Pick<FsEntryMeta, "name" | "kind">[]): void {
    if (entries.length === 0) return;
    ui.shelfItems = addShelfItems(ui.shelfItems, dirPath, entries);
    ui.shelfOpen = true;
    deps.controller?.setNotice(`Parked ${entries.length} ${entries.length === 1 ? "item" : "items"} in Drop Zone.`);
  }
  function parkSelected(): void {
    if (deps.view.kind !== "ready" || deps.visibleSelection.size === 0) return;
    parkEntries(deps.view.path, deps.filteredEntries.filter((e) => deps.visibleSelection.has(e.name)));
    deps.selectedNames = new Set();
  }

  async function deliverShelf(mode: "copy" | "move"): Promise<void> {
    if (deps.view.kind !== "ready" || !ui.shelfItems.length || (mode === "move" && deps.draftHeld?.())) return;
    const items = [...ui.shelfItems];
    await deps.controller?.runMutation(async (signal, dirPath) => {
      const guard = withoutReplacing();
      const res = await executeShelfTransfer(mode, items, dirPath, signal, guard.fetcher);
      if (mode === "move" && res.transferred.length > 0) {
        pushUndo({ kind: "move", pairs: res.transferred, label: `Move ${res.transferred.length} shelf item(s)` });
        const moved = new Set(res.transferredPaths);
        ui.shelfItems = ui.shelfItems.filter((item) => !moved.has(item.path));
      }
      if (ui.workspace.splitOpen) ui.splitRefreshSeq += 1;
      const verb = mode === "copy" ? "Copied" : "Moved";
      const notice = res.transferred.length > 0
        ? `${verb} ${res.transferred.length} ${res.transferred.length === 1 ? "item" : "items"} from shelf.`
        : res.skipped.length > 0 ? "All parked items are already in this folder." : "";
      return { notice, actionError: refusal(mode, res.failed, guard) };
    }, `Could not ${mode} shelf items.`);
  }

  async function applyBatchRename(rows: readonly BatchRenameRow[]): Promise<void> {
    if (deps.view.kind !== "ready" || deps.draftHeld?.()) return;
    const steps = buildSafeRenameSteps(rows, deps.view.entries.map((e) => e.name));
    if (steps.length === 0) { ui.batchRenameOpen = false; return; }
    const ok = await deps.controller?.runMutation(async (signal, dirPath) => {
      const guard = withoutReplacing();
      const res = await executeBatchRename(dirPath, steps, signal, guard.fetcher);
      if (res.applied.length > 0) {
        pushUndo({ kind: "rename", dir: dirPath, pairs: res.applied, label: `Batch rename (${res.applied.length})` });
      }
      if (ui.workspace.splitOpen) ui.splitRefreshSeq += 1;
      const notice = res.applied.length > 0
        ? `Renamed ${res.applied.length} ${res.applied.length === 1 ? "item" : "items"}.` : "";
      return { notice, actionError: refusal("rename", res.failed, guard) };
    }, "Could not complete batch rename.");
    if (ok) { ui.batchRenameOpen = false; deps.selectedNames = new Set(); }
  }

  async function transferAcrossPanes(mode: "copy" | "move", fromDir: string, names: readonly string[], destDir: string): Promise<void> {
    if (names.length === 0 || (mode === "move" && deps.draftHeld?.())) return;
    await deps.controller?.runMutation(async (signal) => {
      const guard = withoutReplacing();
      const res = await batchTransferFsEntries(mode, fromDir, names, destDir, signal, guard.fetcher);
      if (mode === "move" && res.transferred.length > 0) {
        pushUndo({
          kind: "move",
          pairs: res.transferred.map((n) => ({ from: joinFsPath(fromDir, n), to: joinFsPath(destDir, n) })),
          label: `Move ${res.transferred.length} item(s)`,
        });
      }
      ui.splitRefreshSeq += 1;
      if (mode === "move") deps.selectedNames = new Set();
      const verb = mode === "copy" ? "Copied" : "Moved";
      const notice = res.transferred.length > 0 ? `${verb} ${res.transferred.length} item(s) to "${destDir}".` : "";
      return { notice, actionError: refusal(mode, res.failed, guard) };
    }, `Could not ${mode} items between panes.`);
  }

  async function runUndoOrRedo(direction: "undo" | "redo"): Promise<void> {
    const popped = direction === "undo" ? popUndo(ui.undoStack) : popRedo(ui.undoStack);
    if (!popped || deps.draftHeld?.()) return;
    const toExecute = direction === "undo" ? invertUndoEntry(popped.entry) : popped.entry;
    await deps.controller?.runMutation(async (signal) => {
      const guard = withoutReplacing();
      const res = await executeUndoEntry(toExecute, signal, guard.fetcher);
      if (res.applied > 0) ui.undoStack = popped.nextStack;
      if (ui.workspace.splitOpen) ui.splitRefreshSeq += 1;
      const prefix = direction === "undo" ? "Undid" : "Redid";
      const notice = res.applied > 0 ? `${prefix}: ${popped.entry.label}.` : "";
      return { notice, actionError: refusal(direction, res.failed, guard) };
    }, `Could not ${direction} last file action.`);
  }

  const handleKeydown = (event: KeyboardEvent): void => dispatchFilesKeydown(event, {
    get view() { return deps.view; },
    get filteredEntries() { return deps.filteredEntries; },
    get visibleSelection() { return deps.visibleSelection; },
    get selectedName() { return deps.selectedName; },
    set selectedName(v) { deps.selectedName = v; },
    get selectedNames() { return deps.selectedNames; },
    set selectedNames(v) { deps.selectedNames = v; },
    ui,
    get headerApi() { return deps.headerApi; },
    goParent: () => { if (deps.goParent) deps.goParent(); else void deps.controller?.goParent(); },
    goHistory, openNewTab, closeActiveTab: () => closeTabById(ui.workspace.activeTabId),
    reopenTab, toggleSplit, toggleHidden: deps.toggleHidden, runUndoOrRedo: (d) => { void runUndoOrRedo(d); },
    closePreview: deps.closePreview, toggleQuickLook: deps.toggleQuickLook,
    startRename: deps.startRename, handleActivateEntry: deps.handleActivateEntry,
  });

  return {
    shouldSuppressHistory, pushUndo, openNewTab, switchTab, closeTabById, reopenTab,
    goHistory, setModeAndTab, toggleSplit, toggleBookmarkCurrent,
    removeBookmarkPath: (p: string) => { ui.bookmarks = removeBookmark(ui.bookmarks, p); },
    updateSplitPath: (p: string) => { ui.workspace = setSplitPath(ui.workspace, p); },
    parkEntries, parkSelected,
    removeShelf: (path: string) => { ui.shelfItems = removeShelfItem(ui.shelfItems, path); },
    clearShelf: () => { ui.shelfItems = []; },
    deliverShelf, applyBatchRename, transferAcrossPanes, runUndoOrRedo, handleKeydown,
  };
}
