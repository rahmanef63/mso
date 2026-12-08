<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { syncFilesMobileNav } from "./files-nav.ts";
  import { createFilesActions } from "./files-actions.ts";
  import { createAtlasActions, type AtlasUiBag } from "./files-atlas-actions.ts";
  import { joinFsPath, type FilesState } from "./files-controller.ts";
  import { normalizeViewMode } from "./files-select-actions.ts";
  import { mountFilesWorkspace } from "./files-mount.ts";
  import { type FsUsageInfo, type UploadProgressState } from "./files-extended-api.ts";
  import { filterAndSortEntries, type SortDir, type SortField } from "./files-meta.ts";
  import { buildPathSegments } from "./files-path-utils.ts";
  import { normalizeShelfItems } from "./files-shelf.ts";
  import { createUndoStack, normalizeUndoStack } from "./files-undo.ts";
  import { canTabGoBack, canTabGoForward, createWorkspaceState, getActiveTab, normalizeWorkspaceState, recordTabNavigation, setActivePane } from "./files-workspace-state.ts";
  import FilesOpsPanel from "./FilesOpsPanel.svelte";
  import FilesChromeHeader, { type FilesViewMode } from "./FilesChromeHeader.svelte";
  import FilesChromeParts from "./FilesChromeParts.svelte";
  import FilesSortBar from "./FilesSortBar.svelte";
  import FilesUploadBar from "./FilesUploadBar.svelte";
  import FilesZipPanel from "./FilesZipPanel.svelte";
  import FilesEntryPane from "./FilesEntryPane.svelte";
  import FilesPreviewPane from "./FilesPreviewPane.svelte";
  import FilesNewFolderForm from "./FilesNewFolderForm.svelte";
  import FilesWorkspaceBars from "./FilesWorkspaceBars.svelte";
  import FilesSplitPane from "./FilesSplitPane.svelte";
  import { getWinState, setWinState } from "../shell/window-feature-state.ts";
  import type { ChromeProfile } from "../shell/chrome-profile.ts";
  import { designProfileFor, type MobileNavSpec } from "../shell/shell-design.ts";
  import "./files-chrome.css";
  import "./files-atlas.css";

  type SavedDraft = { editing: boolean; editPath: string | null; draft: string };
  let { winId, initialPath = "~", resolvedChrome = "macos", onPathChange, onDirtyChange, onOpenInMediaViewer, onMobileNavChange }: {
    winId?: string; initialPath?: string; resolvedChrome?: ChromeProfile;
    onPathChange?: (path: string) => void; onDirtyChange?: (dirty: boolean) => void;
    onOpenInMediaViewer?: (path: string) => void; onMobileNavChange?: (nav: MobileNavSpec | null) => void;
  } = $props();

  const uid = $props.id();
  let design = $derived(designProfileFor(resolvedChrome));
  let variant = $derived(design.filesVariant);
  let isMobileVariant = $derived(variant === "ios-files" || variant === "android-files");

  let view = $state<FilesState>({ kind: "loading", path: "~" }), viewMode = $state<FilesViewMode>("list");
  let sortField = $state<SortField>("name"), sortDir = $state<SortDir>("asc"), showHidden = $state(true);
  let filterText = $state(""), selectedName = $state<string | null>(null), selectedNames = $state<Set<string>>(new Set());
  let sidebarOpen = $state(false), openMenuName = $state<string | null>(null), dragActive = $state(false);
  let creatingFolder = $state(false), newFolderName = $state(""), confirmDeleteName = $state<string | null>(null);
  let renamingName = $state<string | null>(null), renameDraft = $state(""), zipTargets = $state<string[] | null>(null);
  let editing = $state(false), editPath = $state<string | null>(null), draft = $state("");
  let uploading = $state(false), uploadCount = $state(0), uploadProgress = $state<UploadProgressState | null>(null);
  let diskUsage = $state<FsUsageInfo | null>(null), usageLoading = $state(false);
  let atlasUi = $state<AtlasUiBag>({ workspace: createWorkspaceState("~", "list"), shelfItems: [], shelfOpen: false, opsOpen: false, undoStack: createUndoStack(), batchRenameOpen: false, quickJumpOpen: false, splitRefreshSeq: 0 });
  let controller: import("./files-mount.ts").FilesController | undefined, hydrated = false;
  let newFolderInput = $state<HTMLInputElement | undefined>(undefined), editorEl = $state<HTMLTextAreaElement | undefined>(undefined);
  let uploadBar = $state<{ openPicker: () => void } | undefined>(undefined), headerApi = $state<{ focusAddressBar: () => void; focusFilterInput: () => void } | undefined>(undefined);
  let filteredEntries = $derived.by(() => (view.kind === "ready" ? filterAndSortEntries(view.entries, { query: filterText, showHidden, sort: { field: sortField, dir: sortDir } }) : []));
  let pathSegments = $derived(buildPathSegments(view.path, view.kind === "ready" ? view.roots : []));
  let folderTitle = $derived(pathSegments.at(-1)?.label ?? "Files");
  let parentTitle = $derived(pathSegments.length > 1 ? pathSegments.at(-2)?.label ?? "Files" : "Home");
  let visibleSelection = $derived(new Set([...selectedNames].filter((n) => filteredEntries.some((e) => e.name === n))));
  let activeTab = $derived(getActiveTab(atlasUi.workspace));
  let isDirty = $derived(editing && view.kind === "ready" && view.preview.kind === "ready" && view.preview.path === editPath && draft !== view.preview.content);

  $effect(() => {
    const { workspace, shelfItems, undoStack } = atlasUi;
    onDirtyChange?.(isDirty);
    setWinState<SavedDraft>(winId, "files.draft", { editing, editPath, draft });
    if (hydrated) { setWinState(winId, "files.workspace", workspace); setWinState(winId, "files.shelf", shelfItems); setWinState(winId, "files.undo", undoStack); }
  });
  $effect(() => {
    const mobile = isMobileVariant, cur = view;
    untrack(() => syncFilesMobileNav({ mobile, view: cur, folderTitle, parentTitle, closePreview, goParent: () => void controller?.goParent(), sink: onMobileNavChange }));
  });

  const actions = createFilesActions({
    get view() { return view; }, get selectedNames() { return visibleSelection; }, set selectedNames(v) { selectedNames = new Set(v); },
    get selectedName() { return selectedName; }, set selectedName(v) { selectedName = v; }, get filteredEntries() { return filteredEntries; },
    get creatingFolder() { return creatingFolder; }, set creatingFolder(v) { creatingFolder = v; }, get newFolderName() { return newFolderName; }, set newFolderName(v) { newFolderName = v; },
    get renamingName() { return renamingName; }, set renamingName(v) { renamingName = v; }, get renameDraft() { return renameDraft; }, set renameDraft(v) { renameDraft = v; },
    get confirmDeleteName() { return confirmDeleteName; }, set confirmDeleteName(v) { confirmDeleteName = v; },
    get editing() { return editing; }, set editing(v) { editing = v; }, get editPath() { return editPath; }, set editPath(v) { editPath = v; },
    get draft() { return draft; }, set draft(v) { draft = v; }, get uploading() { return uploading; }, set uploading(v) { uploading = v; },
    get uploadCount() { return uploadCount; }, set uploadCount(v) { uploadCount = v; }, get uploadProgress() { return uploadProgress; }, set uploadProgress(v) { uploadProgress = v; },
    get dragActive() { return dragActive; }, set dragActive(v) { dragActive = v; }, get diskUsage() { return diskUsage; }, set diskUsage(v) { diskUsage = v; },
    get usageLoading() { return usageLoading; }, set usageLoading(v) { usageLoading = v; }, get openMenuName() { return openMenuName; }, set openMenuName(v) { openMenuName = v; },
    get sidebarOpen() { return sidebarOpen; }, set sidebarOpen(v) { sidebarOpen = v; }, get viewMode() { return viewMode; }, set viewMode(v) { viewMode = v; },
    get sortField() { return sortField; }, set sortField(v) { sortField = v; }, get sortDir() { return sortDir; }, set sortDir(v) { sortDir = v; },
    get newFolderInput() { return newFolderInput; }, get editorEl() { return editorEl; }, get controller() { return controller; }, get winId() { return winId; },
    navigateHref: setWinState, onUndoEntry: (entry) => atlas.pushUndo(entry),
  });
  const {
    setMode, closePreview, navigateTo, handleOpenResult, toggleSelect, toggleSelectAll, handleSortColumn, handleActivateEntry, toggleQuickLook, loadUsage, handleUpload,
    handleDragOver, handleDragLeave, handleDrop, copyPathText, toggleNewFolder, submitNewFolder, startRename, submitRename, startEdit, saveEdit, startDelete, confirmDelete,
    handleBatchDelete, handleBatchTransfer,
  } = actions;

  const atlas = createAtlasActions({
    get view() { return view; }, get filteredEntries() { return filteredEntries; }, get visibleSelection() { return visibleSelection; },
    get selectedName() { return selectedName; }, set selectedName(v) { selectedName = v; },
    get selectedNames() { return selectedNames; }, set selectedNames(v) { selectedNames = new Set(v); },
    ui: atlasUi, get viewMode() { return viewMode; }, set viewMode(v) { viewMode = v; },
    get controller() { return controller; }, get headerApi() { return headerApi; },
    navigateTo, closePreview, toggleQuickLook, startRename, handleActivateEntry, setMode,
  });

  onMount(() => {
    atlasUi.workspace = normalizeWorkspaceState(getWinState(winId, "files.workspace", null), initialPath, viewMode);
    atlasUi.shelfItems = normalizeShelfItems(getWinState(winId, "files.shelf", []));
    atlasUi.undoStack = normalizeUndoStack(getWinState(winId, "files.undo", null));
    hydrated = true;
    const mounted = mountFilesWorkspace(
      { winId, initialPath: getActiveTab(atlasUi.workspace).path, loadUsage, onState: (next) => {
        view = next;
        if (next.kind === "ready" && !atlas.shouldSuppressHistory()) atlasUi.workspace = recordTabNavigation(atlasUi.workspace, atlasUi.workspace.activeTabId, next.path);
      }, onPath: (p) => onPathChange?.(p) },
      {
        get view() { return view; }, get viewMode() { return viewMode; }, set viewMode(v) { viewMode = normalizeViewMode(v); },
        get editing() { return editing; }, set editing(v) { editing = v; }, get editPath() { return editPath; }, set editPath(v) { editPath = v; },
        get draft() { return draft; }, set draft(v) { draft = v; }, get creatingFolder() { return creatingFolder; }, set creatingFolder(v) { creatingFolder = v; },
        get confirmDeleteName() { return confirmDeleteName; }, set confirmDeleteName(v) { confirmDeleteName = v; }, get renamingName() { return renamingName; }, set renamingName(v) { renamingName = v; },
        get openMenuName() { return openMenuName; }, set openMenuName(v) { openMenuName = v; }, get zipTargets() { return zipTargets; }, set zipTargets(v) { zipTargets = v; },
        get selectedNames() { return selectedNames; }, set selectedNames(v) { selectedNames = v; },
      } as never,
    );
    controller = mounted.controller;
    return () => { onMobileNavChange?.(null); controller?.dispose(); };
  });
</script>

<!-- Row activation hooks stay for E2E: data-entry-open, data-delete-entry. Header actions: "New folder", "Edit", "Save", "Confirm delete". -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<section class={`files-shell is-${variant}`} aria-labelledby={`${uid}-title`} aria-busy={view.kind === "loading" || (view.kind === "ready" && view.busy)}
  data-files-state={view.kind} data-files-variant={variant} data-shell-family={design.family} tabindex="-1" onkeydown={atlas.handleKeydown}
  onclick={() => { openMenuName = null; atlasUi.workspace = setActivePane(atlasUi.workspace, "primary"); }} ondragover={handleDragOver} ondragleave={handleDragLeave} ondrop={handleDrop}>
  <h2 id={`${uid}-title`} class="sr-only">Files ({variant})</h2>
  <FilesChromeHeader bind:this={headerApi} {uid} {variant} path={view.path} {folderTitle} {pathSegments} canGoParent={view.kind === "ready" && Boolean(view.parent)}
    canGoBack={canTabGoBack(activeTab)} canGoForward={canTabGoForward(activeTab)} loading={view.kind === "loading"} busy={view.kind === "ready" && view.busy} {viewMode}
    previewOpen={view.kind === "ready" && view.preview.kind !== "idle"} splitOpen={atlasUi.workspace.splitOpen} opsOpen={atlasUi.opsOpen} shelfCount={atlasUi.shelfItems.length}
    canUndo={atlasUi.undoStack.undo.length > 0} canRedo={atlasUi.undoStack.redo.length > 0} bind:filterText bind:sidebarOpen {creatingFolder}
    onGoParent={() => void controller?.goParent()} onGoBack={() => atlas.goHistory(-1)} onGoForward={() => atlas.goHistory(1)} onNavigate={navigateTo}
    onViewMode={atlas.setModeAndTab} onTogglePreview={toggleQuickLook} onTriggerUpload={() => uploadBar?.openPicker()} onToggleNewFolder={() => void toggleNewFolder()}
    onRefresh={() => void controller?.refresh()} onNewTab={atlas.openNewTab} onToggleSplit={atlas.toggleSplit} onToggleOps={() => { atlasUi.opsOpen = !atlasUi.opsOpen; }}
    onToggleShelf={() => { atlasUi.shelfOpen = !atlasUi.shelfOpen; }} onOpenQuickJump={() => { atlasUi.quickJumpOpen = !atlasUi.quickJumpOpen; }}
    onUndo={() => void atlas.runUndoOrRedo("undo")} onRedo={() => void atlas.runUndoOrRedo("redo")} />
  <FilesWorkspaceBars {uid} {view} {atlasUi} selectedNames={[...visibleSelection]} {atlas} onJump={navigateTo} />
  <FilesUploadBar bind:this={uploadBar} {uid} currentPath={view.path} {dragActive} {uploading} {uploadCount} progress={uploadProgress} onPickFiles={(items) => void handleUpload(items)} />
  {#if view.kind === "loading"}
    <p class="files-status" role="status" aria-live="polite">Loading directory contents...</p>
  {:else if view.kind === "error"}
    <div class="feedback error" role="alert"><p>{view.message}</p><button type="button" onclick={() => void controller?.refresh()}>Retry</button></div>
  {:else}
    {@const ready = view}
    {#if ready.notice}<p class="feedback ok files-toast-bar" role="status" aria-live="polite">{ready.notice}</p>{/if}
    {#if ready.actionError}<p class="feedback error files-toast-bar" role="alert">{ready.actionError}</p>{/if}
    {#if creatingFolder}
      <div class="files-inline-drawer"><FilesNewFolderForm {uid} busy={ready.busy} bind:name={newFolderName} bind:inputEl={newFolderInput} onSubmit={(e) => void submitNewFolder(e)}
        onCancel={() => { creatingFolder = false; newFolderName = ""; }} onEscape={() => { creatingFolder = false; }} /></div>
    {/if}
    {#if zipTargets && zipTargets.length > 0}<div class="files-inline-drawer"><FilesZipPanel {uid} basePath={ready.path} names={zipTargets} onClose={() => { zipTargets = null; }} /></div>{/if}
    {#if atlasUi.opsOpen && !(isMobileVariant && ready.preview.kind !== "idle")}
      <div class="files-inline-drawer"><FilesOpsPanel currentPath={ready.path} onOpenResult={handleOpenResult} onMutated={() => void controller?.refresh()} /></div>
    {/if}
    {#if !(isMobileVariant && ready.preview.kind !== "idle")}
      <FilesSortBar {uid} {variant} currentPath={ready.path} busy={ready.busy} {sortField} {sortDir} {showHidden} bind:filterText totalCount={filteredEntries.length}
        selectedCount={visibleSelection.size} onSortField={(f) => { sortField = f; }} onToggleSortDir={() => { sortDir = sortDir === "asc" ? "desc" : "asc"; }}
        onToggleHidden={() => { showHidden = !showHidden; }} onSelectAll={toggleSelectAll} onClearSelection={() => { selectedNames = new Set(); }}
        onBatchTransfer={(m, d) => void handleBatchTransfer(m, d)} onParkSelected={atlas.parkSelected} onOpenBatchRename={() => { atlasUi.batchRenameOpen = true; }}
        onBatchZip={() => { zipTargets = [...visibleSelection]; }} onBatchDelete={() => void handleBatchDelete()} />
    {/if}
    <div class="files-body" class:has-sidebar={variant === "finder" || variant === "explorer"}>
      {#if variant === "finder" || variant === "explorer"}
        <FilesChromeParts mode="sidebar" {variant} currentPath={ready.path} parent={ready.parent} {parentTitle} {sidebarOpen} bind:filterText roots={ready.roots}
          {diskUsage} {usageLoading} shelfCount={atlasUi.shelfItems.length} splitOpen={atlasUi.workspace.splitOpen} onToggleShelf={() => { atlasUi.shelfOpen = !atlasUi.shelfOpen; }}
          onToggleSplit={atlas.toggleSplit} onOpenQuickJump={() => { atlasUi.quickJumpOpen = true; }} onRefreshUsage={() => void loadUsage(ready.path)} onNavigate={navigateTo}
          onGoParent={() => void controller?.goParent()} />
      {/if}
      <div class="files-main" class:has-preview={ready.preview.kind !== "idle"} class:has-split={atlasUi.workspace.splitOpen} class:columns-mode={variant === "finder" && viewMode === "columns"}>
        {#if !(isMobileVariant && ready.preview.kind !== "idle")}
          <div class="entry-pane">
            {#if filteredEntries.length === 0}
              <p class="empty-msg">{filterText.trim() || !showHidden ? "No matching files in this folder." : "This directory is empty."}</p>
            {:else}
              <FilesEntryPane mode={viewMode === "grid" ? "grid" : viewMode === "columns" ? "table" : "list"} {variant} {uid} entries={filteredEntries} dirPath={ready.path}
                busy={ready.busy} {selectedName} {selectedNames} previewName={ready.preview.kind !== "idle" ? ready.preview.name : null} {openMenuName} {renamingName}
                bind:renameDraft {confirmDeleteName} {sortField} {sortDir} onSortColumn={handleSortColumn} onToggleSelect={toggleSelect} onToggleSelectAll={toggleSelectAll}
                onActivate={handleActivateEntry} onPreview={(e) => void controller?.openFile(e)} onToggleMenu={(n) => { openMenuName = openMenuName === n ? null : n; }}
                onCloseMenu={() => { openMenuName = null; }} onStartRename={startRename} onSubmitRename={(n) => void submitRename(n)} onCancelRename={() => { renamingName = null; }}
                onCopyPath={(n) => void copyPathText(joinFsPath(ready.path, n))} onZipEntry={(n) => { zipTargets = [n]; }} onStartDelete={startDelete}
                onConfirmDelete={(n) => void confirmDelete(n)} onCancelDelete={() => { confirmDeleteName = null; }} />
            {/if}
          </div>
        {/if}
        {#if atlasUi.workspace.splitOpen}
          <FilesSplitPane {uid} initialPath={atlasUi.workspace.splitPath} primaryPath={ready.path} primarySelectedNames={[...visibleSelection]} active={atlasUi.workspace.activePane === "secondary"}
            refreshSignal={atlasUi.splitRefreshSeq} onFocusPane={() => { atlasUi.workspace = setActivePane(atlasUi.workspace, "secondary"); }} onPathChange={atlas.updateSplitPath}
            onTransferFromPrimary={(m, dest) => void atlas.transferAcrossPanes(m, ready.path, [...visibleSelection], dest)} onTransferToPrimary={(m, from, names) => void atlas.transferAcrossPanes(m, from, names, ready.path)}
            onParkEntries={atlas.parkEntries} onPreviewFile={(p) => void controller?.openFile(p)} onClose={atlas.toggleSplit} />
        {/if}
        {#if ready.preview.kind !== "idle"}
          <FilesPreviewPane {uid} preview={ready.preview} busy={ready.busy} {editing} {editPath} bind:draft bind:editorEl onCopyPath={(p) => void copyPathText(p)}
            onClose={closePreview} onStartEdit={(p, c) => void startEdit(p, c)} onSaveEdit={(p) => void saveEdit(p)}
            onCancelEdit={() => { editing = false; editPath = null; draft = ""; }} onOpenViewer={(p) => onOpenInMediaViewer?.(p)} />
        {/if}
      </div>
    </div>
    <FilesChromeParts mode="footer" {variant} currentPath={ready.path} parent={ready.parent} {parentTitle} {pathSegments} itemCount={filteredEntries.length}
      selectedCount={visibleSelection.size} {selectedName} {diskUsage} {usageLoading} onRefreshUsage={() => void loadUsage(ready.path)} onNavigate={navigateTo} onGoParent={() => void controller?.goParent()} />
  {/if}
</section>
