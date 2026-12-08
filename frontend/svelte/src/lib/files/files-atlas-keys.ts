import type { FsEntryMeta } from "./files-api.ts";
import type { FilesState } from "./files-controller-types.ts";
import type { ShelfItem } from "./files-shelf.ts";
import type { FilesUndoStack } from "./files-undo.ts";
import type { FilesWorkspaceState } from "./files-workspace-state.ts";
import { setActivePane, tabLabel } from "./files-workspace-state.ts";
import { joinFsPath } from "./files-path-utils.ts";
import {
  isEditableTarget,
  matchFilesShortcut,
  type QuickJumpCandidate,
} from "./files-shortcuts.ts";

export type AtlasUiBag = {
  workspace: FilesWorkspaceState;
  shelfItems: ShelfItem[];
  shelfOpen: boolean;
  opsOpen: boolean;
  undoStack: FilesUndoStack;
  batchRenameOpen: boolean;
  quickJumpOpen: boolean;
  splitRefreshSeq: number;
};

export function buildQuickJumpCandidates(
  view: FilesState,
  workspace: FilesWorkspaceState,
): QuickJumpCandidate[] {
  const out: QuickJumpCandidate[] = [];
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
  toggleSplit: () => void;
  runUndoOrRedo: (dir: "undo" | "redo") => void;
  closePreview: () => void;
  toggleQuickLook: () => void;
  startRename: (name: string) => void;
  handleActivateEntry: (entry: FsEntryMeta) => void;
};

export function dispatchFilesKeydown(event: KeyboardEvent, ctx: KeyHandlerCtx): void {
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
    if (ctx.ui.quickJumpOpen) { ctx.ui.quickJumpOpen = false; event.preventDefault(); return; }
    if (ctx.ui.batchRenameOpen) { ctx.ui.batchRenameOpen = false; event.preventDefault(); return; }
    if (ctx.view.kind === "ready" && ctx.view.preview.kind !== "idle") {
      ctx.closePreview();
      event.preventDefault();
      return;
    }
    if (ctx.visibleSelection.size > 0) {
      ctx.selectedNames = new Set();
      event.preventDefault();
    }
    return;
  }

  event.preventDefault();
  if (action === "back") ctx.goHistory(-1);
  else if (action === "forward") ctx.goHistory(1);
  else if (action === "parent") ctx.goParent();
  else if (action === "quickJump") ctx.ui.quickJumpOpen = !ctx.ui.quickJumpOpen;
  else if (action === "focusAddress") ctx.headerApi?.focusAddressBar();
  else if (action === "focusFilter") ctx.headerApi?.focusFilterInput();
  else if (action === "newTab") ctx.openNewTab();
  else if (action === "closeTab") ctx.closeActiveTab();
  else if (action === "reopenTab") ctx.reopenTab();
  else if (action === "toggleSplit") ctx.toggleSplit();
  else if (action === "switchPane" && ctx.ui.workspace.splitOpen) {
    ctx.ui.workspace = setActivePane(
      ctx.ui.workspace,
      ctx.ui.workspace.activePane === "primary" ? "secondary" : "primary",
    );
  } else if (action === "undo") ctx.runUndoOrRedo("undo");
  else if (action === "redo") ctx.runUndoOrRedo("redo");
  else if (action === "quickLook") ctx.toggleQuickLook();
  else if (action === "renameOrBatch") {
    if (ctx.visibleSelection.size >= 2) ctx.ui.batchRenameOpen = true;
    else if (ctx.selectedName) ctx.startRename(ctx.selectedName);
  } else if (action === "cursorDown" || action === "cursorUp") {
    const list = ctx.filteredEntries;
    if (list.length === 0) return;
    const curIdx = list.findIndex((e) => e.name === ctx.selectedName);
    const nextIdx = action === "cursorDown"
      ? (curIdx < 0 ? 0 : Math.min(list.length - 1, curIdx + 1))
      : (curIdx <= 0 ? 0 : curIdx - 1);
    ctx.selectedName = list[nextIdx].name;
  } else if (action === "activateSelected") {
    const entry = ctx.filteredEntries.find((e) => e.name === ctx.selectedName);
    if (entry) ctx.handleActivateEntry(entry);
  }
}
