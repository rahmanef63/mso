<script lang="ts">
  import type { FilesState } from "./files-controller-types.ts";
  import { buildQuickJumpCandidates, type AtlasUiBag, type createAtlasActions } from "./files-atlas-actions.ts";
  import FilesTabBar from "./FilesTabBar.svelte";
  import FilesQuickJump from "./FilesQuickJump.svelte";
  import FilesShelfBar from "./FilesShelfBar.svelte";
  import FilesBatchRenameModal from "./FilesBatchRenameModal.svelte";

  type AtlasActions = ReturnType<typeof createAtlasActions>;

  let {
    uid,
    view,
    atlasUi,
    selectedNames,
    atlas,
    onJump,
  }: {
    uid: string;
    view: FilesState;
    atlasUi: AtlasUiBag;
    selectedNames: readonly string[];
    atlas: AtlasActions;
    onJump: (path: string) => void;
  } = $props();

  let busy = $derived(view.kind === "ready" && view.busy);
  let jumpCandidates = $derived(buildQuickJumpCandidates(view, atlasUi.workspace));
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
