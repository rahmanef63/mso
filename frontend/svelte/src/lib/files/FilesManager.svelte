<script lang="ts">
  import { onMount, untrack } from "svelte";
  import { createPathFollower, syncFilesMobileNav } from "./files-nav.ts";
  import { createFilesActions, isDraftDirty, type FilesActionsDeps } from "./files-actions.ts";
  import { createAtlasActions, type AtlasUiBag } from "./files-atlas-actions.ts";
  import { type FilesState } from "./files-controller.ts";
  import { modesFor, normalizeViewMode, type FilesViewMode } from "./files-view-modes.ts";
  import { mountFilesWorkspace, type SavedFilesDraft } from "./files-mount.ts";
  import { type FsUsageInfo, type UploadProgressState } from "./files-extended-api.ts";
  import { filterAndSortEntries, visibleFileSelection, type FileTypeFilter, type SortDir, type SortField } from "./files-meta.ts";
  import { buildPathSegments } from "./files-path-utils.ts";
  import { isBookmarked } from "./files-bookmarks.ts";
  import { dispatchFilesCommand, type FilesCommandId } from "./files-commands.ts";
  import { createInitialAtlasUi, hydrateAtlasUi, persistAtlasUi } from "./files-atlas-keys.ts";
  import { canTabGoBack, canTabGoForward, getActiveTab, recordTabNavigation, setActivePane } from "./files-workspace-state.ts";
  import FilesOpsPanel from "./FilesOpsPanel.svelte";
  import FilesChromeHeader from "./FilesChromeHeader.svelte";
  import FilesChromeParts from "./FilesChromeParts.svelte";
  import FilesSortBar from "./FilesSortBar.svelte";
  import FilesUploadBar from "./FilesUploadBar.svelte";
  import FilesZipPanel from "./FilesZipPanel.svelte";
  import FolderOverview from "./FolderOverview.svelte";
  import FilesEntryPane from "./FilesEntryPane.svelte";
  import FilesPreviewPane from "./FilesPreviewPane.svelte";
  import FilesFeedback from "./FilesFeedback.svelte";
  import FilesNewFolderForm from "./FilesNewFolderForm.svelte";
  import FilesWorkspaceBars from "./FilesWorkspaceBars.svelte";
  import FilesSplitPane from "./FilesSplitPane.svelte";
  import { setWinState } from "../shell/window-feature-state.ts";
  import type { ChromeProfile } from "../shell/chrome-profile.ts";
  import { designProfileFor, type MobileNavSpec } from "../shell/shell-design.ts";
  import { dragEntries, fileDrop, forwardRowClick, marqueeSelect } from "./files-row-gestures.ts";
  import "./files.css";
  let { winId, initialPath = "~", resolvedChrome = "macos", onPathChange, onDirtyChange, onOpenInMediaViewer, onMobileNavChange }: {
    winId?: string; initialPath?: string; resolvedChrome?: ChromeProfile;
    onPathChange?: (path: string) => void; onDirtyChange?: (dirty: boolean) => void;
    onOpenInMediaViewer?: (path: string) => void; onMobileNavChange?: (nav: MobileNavSpec | null) => void;
  } = $props();
  const uid = $props.id();
  let design = $derived(designProfileFor(resolvedChrome)), variant = $derived(design.filesVariant);
  let isMobileVariant = $derived(variant === "ios-files" || variant === "android-files");
  let view = $state<FilesState>({ kind: "loading", path: "~" }), viewMode = $state<FilesViewMode>("list");
  let displayedMode = $derived(modesFor(variant).includes(viewMode) ? viewMode : "list");
  let sortField = $state<SortField>("name"), sortDir = $state<SortDir>("asc"), showHidden = $state(true);
  let fileType = $state<FileTypeFilter>("all"), filterText = $state(""), selectedName = $state<string | null>(null), selectedNames = $state<Set<string>>(new Set());
  let sidebarOpen = $state(false), openMenuName = $state<string | null>(null), dragActive = $state(false);
  let creatingFolder = $state(false), newFolderName = $state(""), confirmDeleteName = $state<string | null>(null);
  let renamingName = $state<string | null>(null), renameDraft = $state(""), zipTargets = $state<string[] | null>(null);
  let editing = $state(false), editPath = $state<string | null>(null), draft = $state(""), uploading = $state(false), uploadCount = $state(0), uploadProgress = $state<UploadProgressState | null>(null), uploadClash = $state.raw<FilesActionsDeps["uploadClash"]>(null);
  let diskUsage = $state<FsUsageInfo | null>(null), usageLoading = $state(false), atlasUi = $state<AtlasUiBag>(createInitialAtlasUi("~", "list"));
  let controller: import("./files-mount.ts").FilesController | undefined, hydrated = false;
  let newFolderInput = $state<HTMLInputElement | undefined>(undefined), editorEl = $state<HTMLTextAreaElement | undefined>(undefined);
  let uploadBar = $state<{ openPicker: () => void } | undefined>(undefined), headerApi = $state<{ focusAddressBar: () => void; focusFilterInput: () => void } | undefined>(undefined);
  let filteredEntries = $derived.by(() => (view.kind === "ready" ? filterAndSortEntries(view.entries, { query: filterText, fileType, showHidden, sort: { field: sortField, dir: sortDir } }) : []));
  let pathSegments = $derived(buildPathSegments(view.path, view.kind === "ready" ? view.roots : []));
  let folderTitle = $derived(pathSegments.at(-1)?.label ?? "Files"), parentTitle = $derived(pathSegments.length > 1 ? pathSegments.at(-2)?.label ?? "Files" : "Home");
  let visibleSelection = $derived(visibleFileSelection(filteredEntries, selectedNames));
  let activeTab = $derived(getActiveTab(atlasUi.workspace)), currentBookmarked = $derived(isBookmarked(atlasUi.bookmarks, view.path));
  let isDirty = $derived(isDraftDirty(view, editing, editPath, draft));
  $effect(() => {
    void atlasUi.workspace; void atlasUi.shelfItems; void atlasUi.undoStack; void atlasUi.bookmarks;
    onDirtyChange?.(isDirty);
    setWinState<SavedFilesDraft>(winId, "files.draft", { editing, editPath, draft });
    if (hydrated) persistAtlasUi(atlasUi, winId);
  });
  $effect(() => {
    const mobile = isMobileVariant, cur = view;
    untrack(() => syncFilesMobileNav({ mobile, view: cur, folderTitle, parentTitle, closePreview: actions.closePreview, goParent: actions.goParent, sink: onMobileNavChange }));
  });
  const actions = createFilesActions({
    get view() { return view; }, get selectedNames() { return visibleSelection; }, set selectedNames(v) { selectedNames = new Set(v); },
    get selectedName() { return selectedName; }, set selectedName(v) { selectedName = v; }, get filteredEntries() { return filteredEntries; }, get tapOpens() { return isMobileVariant; },
    get creatingFolder() { return creatingFolder; }, set creatingFolder(v) { creatingFolder = v; }, get newFolderName() { return newFolderName; }, set newFolderName(v) { newFolderName = v; },
    get renamingName() { return renamingName; }, set renamingName(v) { renamingName = v; }, get renameDraft() { return renameDraft; }, set renameDraft(v) { renameDraft = v; },
    get confirmDeleteName() { return confirmDeleteName; }, set confirmDeleteName(v) { confirmDeleteName = v; },
    get editing() { return editing; }, set editing(v) { editing = v; }, get editPath() { return editPath; }, set editPath(v) { editPath = v; },
    get draft() { return draft; }, set draft(v) { draft = v; }, get uploading() { return uploading; }, set uploading(v) { uploading = v; },
    get uploadCount() { return uploadCount; }, set uploadCount(v) { uploadCount = v; }, get uploadProgress() { return uploadProgress; }, set uploadProgress(v) { uploadProgress = v; },
    get uploadClash() { return uploadClash; }, set uploadClash(v) { uploadClash = v; }, get dragActive() { return dragActive; }, set dragActive(v) { dragActive = v; }, get diskUsage() { return diskUsage; }, set diskUsage(v) { diskUsage = v; },
    get usageLoading() { return usageLoading; }, set usageLoading(v) { usageLoading = v; }, get openMenuName() { return openMenuName; }, set openMenuName(v) { openMenuName = v; },
    get sidebarOpen() { return sidebarOpen; }, set sidebarOpen(v) { sidebarOpen = v; }, get viewMode() { return viewMode; }, set viewMode(v) { viewMode = v; },
    get sortField() { return sortField; }, set sortField(v) { sortField = v; }, get sortDir() { return sortDir; }, set sortDir(v) { sortDir = v; },
    get newFolderInput() { return newFolderInput; }, get editorEl() { return editorEl; }, get controller() { return controller; }, get winId() { return winId; },
    navigateHref: setWinState, onUndoEntry: (entry) => atlas.pushUndo(entry),
  });
  const atlas = createAtlasActions({
    get view() { return view; }, get filteredEntries() { return filteredEntries; }, get visibleSelection() { return visibleSelection; },
    get selectedName() { return selectedName; }, set selectedName(v) { selectedName = v; },
    get selectedNames() { return selectedNames; }, set selectedNames(v) { selectedNames = new Set(v); },
    ui: atlasUi, get viewMode() { return viewMode; }, set viewMode(v) { viewMode = v; },
    get controller() { return controller; }, get headerApi() { return headerApi; },
    navigateTo: actions.navigateTo, closePreview: actions.closePreview, toggleQuickLook: actions.toggleQuickLook,
    draftHeld: actions.draftHeld, goParent: actions.goParent, toggleHidden: () => { showHidden = !showHidden; }, startRename: renameSelected, handleActivateEntry: actions.handleActivateEntry, setMode: actions.setMode,
  });
  const follower = createPathFollower(untrack(() => initialPath), actions.navigateTo);
  $effect(() => { const next = initialPath; untrack(() => follower.changed(next, view.path)); });
  function renameSelected(name: string) {
    actions.startRename(name);
    if (renamingName === name && ["browser", "tree", "gallery"].includes(displayedMode)) atlas.setModeAndTab("list");
  }
  const openStorage = () => { atlasUi.storageOpen = !atlasUi.storageOpen; if (atlasUi.storageOpen && view.kind === "ready") void actions.loadUsage(view.path); };
  const runCommand = (id: FilesCommandId) => dispatchFilesCommand(id, {
    setMode: atlas.setModeAndTab, toggleHidden: () => { showHidden = !showHidden; }, openNewTab: atlas.openNewTab,
    closeActiveTab: () => atlas.closeTabById(atlasUi.workspace.activeTabId), reopenTab: atlas.reopenTab,
    toggleSplit: (d) => atlas.toggleSplit(d), toggleShelf: () => { atlasUi.shelfOpen = !atlasUi.shelfOpen; },
    toggleBookmark: atlas.toggleBookmarkCurrent, openQuickJump: () => { atlasUi.quickJumpOpen = true; },
    focusAddress: () => headerApi?.focusAddressBar(), focusFilter: () => headerApi?.focusFilterInput(),
    goParent: actions.goParent, goHistory: atlas.goHistory, toggleNewFolder: () => { void actions.toggleNewFolder(); },
    triggerUpload: () => uploadBar?.openPicker(), toggleQuickLook: actions.toggleQuickLook, toggleOps: () => { atlasUi.opsOpen = !atlasUi.opsOpen; },
    toggleStorage: openStorage, openBatchRename: () => { if (visibleSelection.size >= 2) atlasUi.batchRenameOpen = true; },
    undo: () => { void atlas.runUndoOrRedo("undo"); }, redo: () => { void atlas.runUndoOrRedo("redo"); }, refresh: actions.refresh,
  });
  onMount(() => {
    hydrateAtlasUi(atlasUi, winId, initialPath, viewMode); hydrated = true;
    const mounted = mountFilesWorkspace(
      { winId, initialPath: getActiveTab(atlasUi.workspace).path, loadUsage: actions.loadUsage, onState: (next) => {
        view = next;
        if (next.kind === "ready" && !atlas.shouldSuppressHistory()) atlasUi.workspace = recordTabNavigation(atlasUi.workspace, atlasUi.workspace.activeTabId, next.path);
      }, onPath: (p) => { follower.reported(p); onPathChange?.(p); }, onFolderChange: () => { fileType = "all"; filterText = ""; selectedName = null; } },
      {
        get view() { return view; }, get viewMode() { return viewMode; }, set viewMode(v) { viewMode = normalizeViewMode(v); },
        get editing() { return editing; }, set editing(v) { editing = v; }, get editPath() { return editPath; }, set editPath(v) { editPath = v; },
        get draft() { return draft; }, set draft(v) { draft = v; }, get creatingFolder() { return creatingFolder; }, set creatingFolder(v) { creatingFolder = v; },
        get confirmDeleteName() { return confirmDeleteName; }, set confirmDeleteName(v) { confirmDeleteName = v; }, get renamingName() { return renamingName; }, set renamingName(v) { renamingName = v; },
        get openMenuName() { return openMenuName; }, set openMenuName(v) { openMenuName = v; }, get zipTargets() { return zipTargets; }, set zipTargets(v) { zipTargets = v; },
        get selectedNames() { return selectedNames; }, set selectedNames(v) { selectedNames = v; },
      } as never);
    controller = mounted.controller;
    return () => { onMobileNavChange?.(null); controller?.dispose(); };
  });
</script>
<!-- Row activation hooks stay for E2E: data-entry-open, data-delete-entry. Header actions: "New folder", "Edit", "Save", "Confirm delete". -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<section class={`files-shell is-${variant}`} aria-labelledby={`${uid}-title`} aria-busy={view.kind === "loading" || (view.kind === "ready" && view.busy)}
  data-files-state={view.kind} data-files-variant={variant} data-shell-family={design.family} tabindex="-1" onkeydown={(event) => { if (!creatingFolder) atlas.handleKeydown(event); }}
  onclick={() => { openMenuName = null; atlasUi.workspace = setActivePane(atlasUi.workspace, "primary"); }} ondragover={actions.handleDragOver} ondragleave={actions.handleDragLeave} data-drop-dir={view.path}
  ondragstart={(event) => dragEntries(event, visibleSelection, actions.selectNames)} use:fileDrop={{ onUpload: actions.uploadInto, onFiles: (drag, dest, mode) => void atlas.transferAcrossPanes(mode, drag.dirPath, drag.entries.map((e) => e.name), dest) }}>
  <h2 id={`${uid}-title`} class="sr-only">Files ({variant})</h2>
  <FilesChromeHeader bind:this={headerApi} onCopyPath={actions.copyPathText} {variant} path={view.path} {folderTitle} {pathSegments} canGoParent={view.kind === "ready" && Boolean(view.parent)}
    canGoBack={canTabGoBack(activeTab)} canGoForward={canTabGoForward(activeTab)} loading={view.kind !== "ready"} busy={view.kind === "ready" && view.busy} viewMode={displayedMode}
    previewOpen={view.kind === "ready" && view.preview.kind !== "idle"} splitOpen={atlasUi.workspace.splitOpen} opsOpen={atlasUi.opsOpen} storageOpen={atlasUi.storageOpen}
    bookmarked={currentBookmarked} shelfCount={atlasUi.shelfItems.length} canUndo={atlasUi.undoStack.undo.length > 0} canRedo={atlasUi.undoStack.redo.length > 0}
    bind:filterText bind:fileType bind:sidebarOpen {creatingFolder} {sortField} {sortDir} {showHidden}
    onSortField={(field) => { sortField = field; }} onToggleSortDir={() => { sortDir = sortDir === "asc" ? "desc" : "asc"; }}
    onToggleHidden={() => { showHidden = !showHidden; }}
    onGoParent={actions.goParent} onGoBack={() => atlas.goHistory(-1)} onGoForward={() => atlas.goHistory(1)}
    onNavigate={actions.navigateTo} onViewMode={atlas.setModeAndTab} onTogglePreview={actions.toggleQuickLook} onTriggerUpload={() => uploadBar?.openPicker()}
    onToggleNewFolder={() => void actions.toggleNewFolder()} onRefresh={actions.refresh} onToggleBookmark={atlas.toggleBookmarkCurrent} onNewTab={atlas.openNewTab}
    onToggleSplit={() => atlas.toggleSplit()} onToggleOps={() => { atlasUi.opsOpen = !atlasUi.opsOpen; }} onToggleShelf={() => { atlasUi.shelfOpen = !atlasUi.shelfOpen; }}
    onToggleStorage={openStorage} onOpenQuickJump={() => { atlasUi.quickJumpOpen = !atlasUi.quickJumpOpen; }}
    onOpenCommandPalette={() => { atlasUi.commandPaletteOpen = !atlasUi.commandPaletteOpen; }} onUndo={() => void atlas.runUndoOrRedo("undo")} onRedo={() => void atlas.runUndoOrRedo("redo")} />
  <FilesWorkspaceBars {variant} {uid} {view} {folderTitle} {filteredEntries} {diskUsage} {usageLoading} {showHidden} bookmarked={currentBookmarked} {atlasUi} selectedNames={[...visibleSelection]} {atlas}
    onJump={actions.navigateTo} onRunCommand={runCommand} onRefreshUsage={() => { if (view.kind === "ready") void actions.loadUsage(view.path); }} onPreviewEntry={(e) => actions.openFile(e)} />
  <FilesUploadBar bind:this={uploadBar} {uid} currentPath={view.path} {dragActive} {uploading} {uploadCount} progress={uploadProgress} clash={uploadClash?.names ?? null}
    onPickFiles={(items) => void actions.handleUpload(items)} onResolveClash={(choice) => void actions.resolveUploadClash(choice)} />
  {#if view.kind === "loading"}<p class="files-status" role="status" aria-live="polite">Loading directory contents...</p>
  {:else if view.kind === "error"}<div class="feedback error" role="alert"><p>{view.message}</p><button type="button" onclick={() => void controller?.refresh()}>Retry</button></div>
  {:else}
    {@const ready = view}
    {#if creatingFolder}
      <FilesNewFolderForm {uid} path={ready.path} busy={ready.busy} error={ready.actionError} bind:name={newFolderName}
        bind:inputEl={newFolderInput} onSubmit={(e) => void actions.submitNewFolder(e)} onClearError={() => controller?.clearFeedback()}
        onCancel={() => { creatingFolder = false; newFolderName = ""; controller?.clearFeedback(); }} />
    {:else}
      <FilesFeedback notice={ready.notice} error={ready.actionError} onDismiss={() => controller?.clearFeedback()} />
    {/if}
    {#if zipTargets && zipTargets.length > 0}<div class="files-inline-drawer"><FilesZipPanel {uid} basePath={ready.path} names={zipTargets} onClose={() => { zipTargets = null; }} /></div>{/if}
    {#if atlasUi.opsOpen && !(isMobileVariant && ready.preview.kind !== "idle")}<div class="files-inline-drawer"><FilesOpsPanel currentPath={ready.path} onOpenResult={actions.handleOpenResult} onMutated={actions.refresh} /></div>{/if}
    <div class="files-body" class:has-sidebar={variant === "finder" || variant === "explorer"}>
      {#if variant === "finder" || variant === "explorer" || variant === "ios-files"}
        <FilesChromeParts mode="sidebar" {variant} currentPath={ready.path} parent={ready.parent} {parentTitle} {sidebarOpen} roots={ready.roots}
          bookmarks={atlasUi.bookmarks} {diskUsage} {usageLoading} shelfCount={atlasUi.shelfItems.length} splitOpen={atlasUi.workspace.splitOpen}
          onToggleShelf={() => { atlasUi.shelfOpen = !atlasUi.shelfOpen; }} onToggleSplit={() => atlas.toggleSplit()} onOpenQuickJump={() => { atlasUi.quickJumpOpen = true; }}
          onOpenStorage={openStorage} onOpenCommandPalette={() => { atlasUi.commandPaletteOpen = true; }} onRemoveBookmark={atlas.removeBookmarkPath}
          onDropToShelf={(payload) => atlas.parkEntries(payload.dirPath, payload.entries)} onRefreshUsage={() => void actions.loadUsage(ready.path)} onNavigate={actions.navigateTo} onGoParent={actions.goParent} />
      {/if}
      <div class="files-main" class:has-preview={ready.preview.kind !== "idle"} class:has-split={atlasUi.workspace.splitOpen} class:has-split-vertical={atlasUi.workspace.splitOpen && atlasUi.workspace.splitDirection === "vertical"} class:columns-mode={variant === "finder" && viewMode === "columns"}
        use:forwardRowClick use:marqueeSelect={{ item: ".entry-pane [data-entry-row]", attr: "data-entry-row", handle: "[data-drag-handle]", disabled: ready.busy, selected: () => selectedNames, onSelect: actions.selectNames }}>
        {#if !(isMobileVariant && ready.preview.kind !== "idle")}
          <div class="entry-pane" data-drop-dir={ready.path}>
            <FolderOverview {variant} path={ready.path} roots={ready.roots} empty={!filteredEntries.length} hasEntries={ready.entries.length > 0}
              onNavigate={actions.navigateTo} bind:filterText bind:fileType bind:showHidden />
            {#if filteredEntries.length > 0}
              <FilesEntryPane mode={displayedMode} listing={ready.entries} {variant} {uid} {showHidden} entries={filteredEntries} dirPath={ready.path}
                busy={ready.busy} {selectedName} {selectedNames} previewName={ready.preview.kind !== "idle" ? ready.preview.name : null} {openMenuName} {renamingName}
                bind:renameDraft {confirmDeleteName} {sortField} {sortDir} onSortColumn={actions.handleSortColumn} onToggleSelect={actions.toggleSelect} onToggleSelectAll={actions.toggleSelectAll}
                onActivate={actions.handleActivateEntry} onSelectNames={actions.selectNames} tapOpens={isMobileVariant} onNavigatePath={actions.navigateTo} onPreviewPath={(p) => actions.openFile(p)} onPreview={(e) => actions.openFile(e)}
                onToggleMenu={(n) => { openMenuName = openMenuName === n ? null : n; }} onCloseMenu={() => { openMenuName = null; }} onStartRename={actions.startRename}
                onSubmitRename={(n) => void actions.submitRename(n)} onCancelRename={() => { renamingName = null; }} onCopyPath={actions.copyPathText}
                onZipEntry={(n) => { zipTargets = [n]; }} onStartDelete={actions.startDelete} onConfirmDelete={(n) => void actions.confirmDelete(n)} onCancelDelete={() => { confirmDeleteName = null; }} />
            {/if}
          </div>
        {/if}
        {#if atlasUi.workspace.splitOpen}
          <FilesSplitPane {uid} initialPath={atlasUi.workspace.splitPath} primaryPath={ready.path} primarySelectedNames={[...visibleSelection]} active={atlasUi.workspace.activePane === "secondary"}
            splitDirection={atlasUi.workspace.splitDirection} refreshSignal={atlasUi.splitRefreshSeq} onFocusPane={() => { atlasUi.workspace = setActivePane(atlasUi.workspace, "secondary"); }}
            onPathChange={atlas.updateSplitPath} onToggleDirection={() => atlas.toggleSplit(atlasUi.workspace.splitDirection === "horizontal" ? "vertical" : "horizontal")}
            onTransferFromPrimary={(m, dest) => void atlas.transferAcrossPanes(m, ready.path, [...visibleSelection], dest)} onTransferToPrimary={(m, from, names) => void atlas.transferAcrossPanes(m, from, names, ready.path)}
            onParkEntries={atlas.parkEntries} onPreviewFile={(p) => actions.openFile(p)} onClose={() => atlas.toggleSplit()} />
        {/if}
        {#if ready.preview.kind !== "idle"}
          <FilesPreviewPane {uid} preview={ready.preview} busy={ready.busy} {editing} {editPath} bind:draft bind:editorEl onCopyPath={(p) => void actions.copyPathText(p)}
            onClose={actions.closePreview} onStartEdit={(p, c) => void actions.startEdit(p, c)} onSaveEdit={(p) => void actions.saveEdit(p)}
            onCancelEdit={() => { editing = false; editPath = null; draft = ""; }} onOpenViewer={(p) => onOpenInMediaViewer?.(p)} />
        {/if}
      </div>
    </div>
    {#if !(isMobileVariant && ready.preview.kind !== "idle")}<FilesSortBar {uid} currentPath={ready.path} busy={ready.busy} totalCount={filteredEntries.length}
        selection={visibleSelection} onSelectAll={actions.toggleSelectAll} onClearSelection={() => { selectedNames = new Set(); selectedName = null; }}
        onBatchTransfer={(m, d) => void actions.handleBatchTransfer(m, d)} onParkSelected={atlas.parkSelected} onOpenBatchRename={() => { atlasUi.batchRenameOpen = true; }}
        onBatchZip={() => { zipTargets = [...visibleSelection]; }} onBatchDelete={() => void actions.handleBatchDelete()} />{/if}
    <FilesChromeParts mode="footer" {variant} currentPath={ready.path} parent={ready.parent} {parentTitle} itemCount={filteredEntries.length}
      selectedCount={visibleSelection.size} {selectedName} {diskUsage} {usageLoading} onRefreshUsage={() => void actions.loadUsage(ready.path)} onNavigate={actions.navigateTo} onGoParent={actions.goParent} />
  {/if}
</section>
