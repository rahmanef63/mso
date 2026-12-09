import { fuzzyScore } from "./files-shortcuts.ts";

export type FilesCommandGroup = "View" | "Workspace" | "Navigation" | "Actions";

export type FilesCommandId =
  | "view:grid"
  | "view:list"
  | "view:columns"
  | "view:tree"
  | "view:toggleHidden"
  | "ws:newTab"
  | "ws:closeTab"
  | "ws:reopenTab"
  | "ws:splitHorizontal"
  | "ws:splitVertical"
  | "ws:toggleShelf"
  | "ws:toggleBookmark"
  | "nav:quickJump"
  | "nav:focusAddress"
  | "nav:focusFilter"
  | "nav:parent"
  | "nav:back"
  | "nav:forward"
  | "act:newFolder"
  | "act:upload"
  | "act:quickLook"
  | "act:ops"
  | "act:storage"
  | "act:batchRename"
  | "act:undo"
  | "act:redo"
  | "act:refresh";

export type FilesCommandItem = {
  id: FilesCommandId;
  group: FilesCommandGroup;
  label: string;
  detail?: string;
  shortcut?: string;
  disabled?: boolean;
};

export type FilesCommandContext = {
  showHidden: boolean;
  splitOpen: boolean;
  splitDirection: "horizontal" | "vertical";
  bookmarked: boolean;
  canBack: boolean;
  canForward: boolean;
  canParent: boolean;
  canCloseTab: boolean;
  canReopenTab: boolean;
  canUndo: boolean;
  canRedo: boolean;
  selectedCount: number;
};

export function buildFilesCommands(ctx: FilesCommandContext): FilesCommandItem[] {
  return [
    { id: "view:grid", group: "View", label: "View: Icons", detail: "Icon grid layout" },
    { id: "view:list", group: "View", label: "View: List", detail: "macOS Finder 4-column list" },
    { id: "view:columns", group: "View", label: "View: Details", detail: "Full details table with sortable headers" },
    { id: "view:tree", group: "View", label: "View: Tree", detail: "Expand folders inline in place" },
    { id: "view:toggleHidden", group: "View", label: ctx.showHidden ? "Hide Dotfiles" : "Show Dotfiles", shortcut: "Ctrl+." },
    { id: "ws:splitHorizontal", group: "Workspace", label: ctx.splitOpen && ctx.splitDirection === "horizontal" ? "Close Split Pane" : "Split Side by Side", shortcut: "Ctrl+Shift+S" },
    { id: "ws:splitVertical", group: "Workspace", label: ctx.splitOpen && ctx.splitDirection === "vertical" ? "Close Split Pane" : "Split Top and Bottom", shortcut: "Ctrl+Alt+S" },
    { id: "ws:newTab", group: "Workspace", label: "New Tab", shortcut: "Alt+T" },
    { id: "ws:closeTab", group: "Workspace", label: "Close Current Tab", shortcut: "Alt+W", disabled: !ctx.canCloseTab },
    { id: "ws:reopenTab", group: "Workspace", label: "Reopen Closed Tab", shortcut: "Alt+Shift+T", disabled: !ctx.canReopenTab },
    { id: "ws:toggleShelf", group: "Workspace", label: "Toggle Drop Zone Shelf", detail: "Park items across folders" },
    { id: "ws:toggleBookmark", group: "Workspace", label: ctx.bookmarked ? "Remove Folder Bookmark" : "Pin Folder to Bookmarks" },
    { id: "nav:quickJump", group: "Navigation", label: "Quick Folder Jump", shortcut: "Ctrl+K" },
    { id: "nav:focusAddress", group: "Navigation", label: "Edit Folder Address", shortcut: "Ctrl+L" },
    { id: "nav:focusFilter", group: "Navigation", label: "Filter Current Folder", shortcut: "Ctrl+F" },
    { id: "nav:parent", group: "Navigation", label: "Go to Parent Folder", shortcut: "Alt+Up", disabled: !ctx.canParent },
    { id: "nav:back", group: "Navigation", label: "Go Back", shortcut: "Alt+Left", disabled: !ctx.canBack },
    { id: "nav:forward", group: "Navigation", label: "Go Forward", shortcut: "Alt+Right", disabled: !ctx.canForward },
    { id: "act:newFolder", group: "Actions", label: "New Folder" },
    { id: "act:upload", group: "Actions", label: "Upload Files" },
    { id: "act:quickLook", group: "Actions", label: "Quick Look Preview", shortcut: "Space" },
    { id: "act:storage", group: "Actions", label: "Storage Analyzer", detail: "Inspect largest files and host disk usage" },
    { id: "act:ops", group: "Actions", label: "Host Search and Transfer", detail: "Search subfolders, copy or move paths" },
    { id: "act:batchRename", group: "Actions", label: "Batch Rename Selected", shortcut: "F2", disabled: ctx.selectedCount < 2 },
    { id: "act:undo", group: "Actions", label: "Undo Last File Operation", shortcut: "Ctrl+Z", disabled: !ctx.canUndo },
    { id: "act:redo", group: "Actions", label: "Redo File Operation", shortcut: "Ctrl+Shift+Z", disabled: !ctx.canRedo },
    { id: "act:refresh", group: "Actions", label: "Refresh Folder" },
  ];
}

export function filterFilesCommands(
  query: string,
  commands: readonly FilesCommandItem[],
): FilesCommandItem[] {
  const q = query.trim();
  if (!q) return [...commands];
  const ranked: Array<{ item: FilesCommandItem; score: number }> = [];
  for (const item of commands) {
    const labelScore = fuzzyScore(q, item.label);
    const groupScore = fuzzyScore(q, `${item.group} ${item.detail ?? ""}`);
    const best = labelScore === null
      ? groupScore
      : groupScore === null
        ? labelScore
        : Math.max(labelScore + 20, groupScore);
    if (best !== null) ranked.push({ item, score: best });
  }
  ranked.sort((a, b) => b.score - a.score);
  return ranked.map((r) => r.item);
}

export type FilesCommandDispatchDeps = {
  setMode: (mode: "grid" | "list" | "columns" | "tree") => void;
  toggleHidden: () => void;
  openNewTab: () => void;
  closeActiveTab: () => void;
  reopenTab: () => void;
  toggleSplit: (dir: "horizontal" | "vertical") => void;
  toggleShelf: () => void;
  toggleBookmark: () => void;
  openQuickJump: () => void;
  focusAddress: () => void;
  focusFilter: () => void;
  goParent: () => void;
  goHistory: (delta: -1 | 1) => void;
  toggleNewFolder: () => void;
  triggerUpload: () => void;
  toggleQuickLook: () => void;
  toggleOps: () => void;
  toggleStorage: () => void;
  openBatchRename: () => void;
  undo: () => void;
  redo: () => void;
  refresh: () => void;
};

export function dispatchFilesCommand(id: FilesCommandId, deps: FilesCommandDispatchDeps): void {
  const map: Record<FilesCommandId, () => void> = {
    "view:grid": () => deps.setMode("grid"),
    "view:list": () => deps.setMode("list"),
    "view:columns": () => deps.setMode("columns"),
    "view:tree": () => deps.setMode("tree"),
    "view:toggleHidden": deps.toggleHidden,
    "ws:newTab": deps.openNewTab,
    "ws:closeTab": deps.closeActiveTab,
    "ws:reopenTab": deps.reopenTab,
    "ws:splitHorizontal": () => deps.toggleSplit("horizontal"),
    "ws:splitVertical": () => deps.toggleSplit("vertical"),
    "ws:toggleShelf": deps.toggleShelf,
    "ws:toggleBookmark": deps.toggleBookmark,
    "nav:quickJump": deps.openQuickJump,
    "nav:focusAddress": deps.focusAddress,
    "nav:focusFilter": deps.focusFilter,
    "nav:parent": deps.goParent,
    "nav:back": () => deps.goHistory(-1),
    "nav:forward": () => deps.goHistory(1),
    "act:newFolder": deps.toggleNewFolder,
    "act:upload": deps.triggerUpload,
    "act:quickLook": deps.toggleQuickLook,
    "act:ops": deps.toggleOps,
    "act:storage": deps.toggleStorage,
    "act:batchRename": deps.openBatchRename,
    "act:undo": deps.undo,
    "act:redo": deps.redo,
    "act:refresh": deps.refresh,
  };
  map[id]?.();
}
