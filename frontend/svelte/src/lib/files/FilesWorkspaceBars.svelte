<script lang="ts">
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import type { FilesState } from "./files-controller-types.ts";
  import type { FsUsageInfo } from "./files-extended-api.ts";
  import { buildFilesCommands, type FilesCommandId } from "./files-commands.ts";
  import { canTabGoBack, canTabGoForward, getActiveTab } from "./files-workspace-state.ts";
  import { buildQuickJumpCandidates, type AtlasUiBag, type createAtlasActions } from "./files-atlas-actions.ts";
  import FilesTabBar from "./FilesTabBar.svelte";
  import FilesQuickJump from "./FilesQuickJump.svelte";
  import FilesShelfBar from "./FilesShelfBar.svelte";
  import FilesBatchRenameModal from "./FilesBatchRenameModal.svelte";
  import FilesCommandPalette from "./FilesCommandPalette.svelte";
  import FilesStorageAnalyzer from "./FilesStorageAnalyzer.svelte";

  type AtlasActions = ReturnType<typeof createAtlasActions>;

  let {
    variant,
    uid,
    view,
    folderTitle = "Files",
    filteredEntries = [],
    diskUsage = null,
    usageLoading = false,
    showHidden = true,
    bookmarked = false,
    atlasUi,
    selectedNames,
    atlas,
    onJump,
    onRunCommand,
    onRefreshUsage,
    onPreviewEntry,
  }: {
    variant: FilesPresentation;
    uid: string;
    view: FilesState;
    folderTitle?: string;
    filteredEntries?: readonly FsEntryMeta[];
    diskUsage?: FsUsageInfo | null;
    usageLoading?: boolean;
    showHidden?: boolean;
    bookmarked?: boolean;
    atlasUi: AtlasUiBag;
    selectedNames: readonly string[];
    atlas: AtlasActions;
    onJump: (path: string) => void;
    onRunCommand?: (id: FilesCommandId) => void;
    onRefreshUsage?: () => void;
    onPreviewEntry?: (entry: FsEntryMeta) => void;
  } = $props();

  let busy = $derived(view.kind === "ready" && view.busy);
  let activeTab = $derived(getActiveTab(atlasUi.workspace));
  let commands = $derived(buildFilesCommands({
    variant,
    showHidden,
    splitOpen: atlasUi.workspace.splitOpen,
    splitDirection: atlasUi.workspace.splitDirection,
    bookmarked,
    canBack: canTabGoBack(activeTab),
    canForward: canTabGoForward(activeTab),
    canParent: view.kind === "ready" && Boolean(view.parent),
    canCloseTab: atlasUi.workspace.tabs.length > 1,
    canReopenTab: atlasUi.workspace.closedTabs.length > 0,
    canUndo: atlasUi.undoStack.undo.length > 0,
    canRedo: atlasUi.undoStack.redo.length > 0,
    selectedCount: selectedNames.length,
  }));
  let jumpCandidates = $derived(buildQuickJumpCandidates(view, atlasUi.workspace, atlasUi.bookmarks));
  let allDirNames = $derived(view.kind === "ready" ? view.entries.map((e) => e.name) : []);
</script>

<FilesTabBar
  tabs={atlasUi.workspace.tabs}
  activeTabId={atlasUi.workspace.activeTabId}
  closedCount={atlasUi.workspace.closedTabs.length}
  onSelectTab={atlas.switchTab}
  onNewTab={atlas.openNewTab}
  onCloseTab={atlas.closeTabById}
  onReopenTab={atlas.reopenTab}
/>

{#if atlasUi.commandPaletteOpen && onRunCommand}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="files-overlay-backdrop" onclick={() => { atlasUi.commandPaletteOpen = false; }}>
    <div class="files-overlay-card" onclick={(e) => e.stopPropagation()}>
      <FilesCommandPalette
        {uid}
        {commands}
        onRun={onRunCommand}
        onClose={() => { atlasUi.commandPaletteOpen = false; }}
      />
    </div>
  </div>
{/if}

{#if atlasUi.quickJumpOpen}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="files-overlay-backdrop" onclick={() => { atlasUi.quickJumpOpen = false; }}>
    <div class="files-overlay-card" onclick={(e) => e.stopPropagation()}>
      <FilesQuickJump
        {uid}
        currentPath={view.path}
        candidates={jumpCandidates}
        onJump={(p) => { atlasUi.quickJumpOpen = false; onJump(p); }}
        onClose={() => { atlasUi.quickJumpOpen = false; }}
      />
    </div>
  </div>
{/if}

{#if atlasUi.storageOpen && view.kind === "ready"}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="files-overlay-backdrop" onclick={() => { atlasUi.storageOpen = false; }}>
    <div class="files-overlay-card is-wide" onclick={(e) => e.stopPropagation()}>
      <FilesStorageAnalyzer
        {folderTitle}
        currentPath={view.path}
        entries={filteredEntries}
        {diskUsage}
        {usageLoading}
        onRefreshUsage={() => onRefreshUsage?.()}
        onPreviewEntry={(entry) => onPreviewEntry?.(entry)}
        onClose={() => { atlasUi.storageOpen = false; }}
      />
    </div>
  </div>
{/if}

{#if atlasUi.batchRenameOpen && view.kind === "ready" && selectedNames.length >= 2}
  <!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
  <div class="files-overlay-backdrop" onclick={() => { atlasUi.batchRenameOpen = false; }}>
    <div class="files-overlay-card is-wide" onclick={(e) => e.stopPropagation()}>
      <FilesBatchRenameModal
        {uid}
        {selectedNames}
        allDirectoryNames={allDirNames}
        {busy}
        onApply={(rows) => void atlas.applyBatchRename(rows)}
        onClose={() => { atlasUi.batchRenameOpen = false; }}
      />
    </div>
  </div>
{/if}

{#if atlasUi.shelfOpen}
  <div class="files-shelf-dock">
    <FilesShelfBar
      items={atlasUi.shelfItems}
      currentPath={view.path}
      {busy}
      onDeliver={(m) => void atlas.deliverShelf(m)}
      onRemove={atlas.removeShelf}
      onClear={atlas.clearShelf}
      onClose={() => { atlasUi.shelfOpen = false; }}
    />
  </div>
{/if}
