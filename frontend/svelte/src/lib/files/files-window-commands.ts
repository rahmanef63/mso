import type { createFilesActions } from "./files-actions.ts";
import type { AtlasActionsDeps, createAtlasActions } from "./files-atlas-actions.ts";
import { dispatchFilesCommand, type FilesCommandId } from "./files-commands.ts";

type WindowControls = Pick<AtlasActionsDeps, "view" | "ui" | "visibleSelection" | "headerApi"> & {
  toggleHidden: () => void;
  triggerUpload: () => void;
};

/** The toolbar and command palette operate on the same window, including after a remount. */
export function filesWindowCommands(
  controls: WindowControls,
  actions: ReturnType<typeof createFilesActions>,
  atlas: ReturnType<typeof createAtlasActions>,
) {
  const { ui } = controls;
  function openStorage() {
    ui.storageOpen = !ui.storageOpen;
    if (ui.storageOpen && controls.view.kind === "ready") void actions.loadUsage(controls.view.path);
  }
  const headerActions = {
    onGoParent: actions.goParent,
    onGoBack: () => atlas.goHistory(-1),
    onGoForward: () => atlas.goHistory(1),
    onNavigate: actions.navigateTo,
    onViewMode: atlas.setModeAndTab,
    onTogglePreview: actions.toggleQuickLook,
    onTriggerUpload: controls.triggerUpload,
    onToggleNewFolder: () => void actions.toggleNewFolder(),
    onRefresh: actions.refresh,
    onToggleBookmark: atlas.toggleBookmarkCurrent,
    onNewTab: atlas.openNewTab,
    onToggleSplit: () => atlas.toggleSplit(),
    onToggleOps: () => { ui.opsOpen = !ui.opsOpen; },
    onToggleShelf: () => { ui.shelfOpen = !ui.shelfOpen; },
    onToggleStorage: openStorage,
    onOpenQuickJump: () => { ui.quickJumpOpen = !ui.quickJumpOpen; },
    onOpenCommandPalette: () => { ui.commandPaletteOpen = !ui.commandPaletteOpen; },
    onUndo: () => void atlas.runUndoOrRedo("undo"),
    onRedo: () => void atlas.runUndoOrRedo("redo"),
    onToggleHidden: controls.toggleHidden,
  };
  const runCommand = (id: FilesCommandId) => dispatchFilesCommand(id, {
    setMode: atlas.setModeAndTab,
    toggleHidden: controls.toggleHidden,
    openNewTab: atlas.openNewTab,
    closeActiveTab: () => atlas.closeTabById(ui.workspace.activeTabId),
    reopenTab: atlas.reopenTab,
    toggleSplit: atlas.toggleSplit,
    toggleShelf: headerActions.onToggleShelf,
    toggleBookmark: atlas.toggleBookmarkCurrent,
    openQuickJump: () => { ui.quickJumpOpen = true; },
    focusAddress: () => controls.headerApi?.focusAddressBar(),
    focusFilter: () => controls.headerApi?.focusFilterInput(),
    goParent: actions.goParent,
    goHistory: atlas.goHistory,
    toggleNewFolder: headerActions.onToggleNewFolder,
    triggerUpload: controls.triggerUpload,
    toggleQuickLook: actions.toggleQuickLook,
    toggleOps: headerActions.onToggleOps,
    toggleStorage: openStorage,
    openBatchRename: () => { if (controls.visibleSelection.size >= 2) ui.batchRenameOpen = true; },
    undo: headerActions.onUndo,
    redo: headerActions.onRedo,
    refresh: actions.refresh,
  });
  return { runCommand, headerActions, openStorage };
}
