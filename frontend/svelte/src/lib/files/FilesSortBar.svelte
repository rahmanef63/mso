<script lang="ts">

  let {
    uid,
    currentPath,
    busy,
    totalCount,
    selection,
    onSelectAll,
    onClearSelection,
    onBatchTransfer,
    onBatchZip,
    onBatchDelete,
    onParkSelected,
    onOpenBatchRename,
  }: {
    uid: string;
    currentPath: string;
    busy: boolean;
    totalCount: number;
    selection: ReadonlySet<string>;
    onSelectAll: () => void;
    onClearSelection: () => void;
    onBatchTransfer: (mode: "copy" | "move", destDir: string) => void;
    onBatchZip: () => void;
    onBatchDelete: () => void;
    onParkSelected?: () => void;
    onOpenBatchRename?: () => void;
  } = $props();

  let selectedCount = $derived(selection.size);
  let batchMode = $state<"copy" | "move" | null>(null);
  let batchDest = $state("");
  let confirmBatchDelete = $state(false);

  // Rows must not move between the two clicks of a double click, so the bar waits out that window.
  let shown = $state(false);
  $effect(() => {
    if (selectedCount === 0) { shown = false; return; }
    const timer = setTimeout(() => { shown = true; }, 500);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    // A confirmation belongs to the exact selection, even after a filter changes.
    void selection;
    confirmBatchDelete = false;
    if (selectedCount === 0) batchMode = null;
  });

  function openBatchTransfer(mode: "copy" | "move") {
    confirmBatchDelete = false;
    if (batchMode === mode) {
      batchMode = null;
      return;
    }
    batchMode = mode;
    batchDest = currentPath;
  }

  function submitBatchTransfer(event: SubmitEvent) {
    event.preventDefault();
    if (!batchMode || !batchDest.trim()) return;
    const mode = batchMode;
    const dest = batchDest.trim();
    batchMode = null;
    onBatchTransfer(mode, dest);
  }
</script>

{#if shown && selectedCount > 0}
<div class="files-controls-wrap has-selection">
    <div class="batch-bar" role="region" aria-label="Selected items actions" data-batch-bar>
      <span class="batch-count">{selectedCount} selected</span>
      <div class="batch-actions">
        {#if selectedCount < totalCount}
          <button type="button" class="compact-btn" disabled={busy} onclick={onSelectAll}>Select all</button>
        {/if}
        <button type="button" class="compact-btn" disabled={busy} onclick={onClearSelection}>Clear</button>
        <button type="button" class="compact-btn" class:primary={batchMode === "copy"} disabled={busy} onclick={() => openBatchTransfer("copy")}>
          Copy
        </button>
        <button type="button" class="compact-btn" class:primary={batchMode === "move"} disabled={busy} onclick={() => openBatchTransfer("move")}>
          Move
        </button>
        {#if onParkSelected}
          <button type="button" class="compact-btn" disabled={busy} onclick={onParkSelected}>Park</button>
        {/if}
        {#if onOpenBatchRename && selectedCount >= 2}
          <button type="button" class="compact-btn" disabled={busy} onclick={onOpenBatchRename}>Batch rename</button>
        {/if}
        <button type="button" class="compact-btn" disabled={busy} onclick={onBatchZip}>Zip</button>
        {#if confirmBatchDelete}
          <button
            type="button"
            class="compact-btn danger"
            disabled={busy}
            onclick={() => { confirmBatchDelete = false; onBatchDelete(); }}
          >
            Confirm delete ({selectedCount})
          </button>
          <button type="button" class="compact-btn" disabled={busy} onclick={() => { confirmBatchDelete = false; }}>
            Cancel
          </button>
        {:else}
          <button
            type="button"
            class="compact-btn danger"
            disabled={busy}
            onclick={() => { batchMode = null; confirmBatchDelete = true; }}
          >
            Delete ({selectedCount})
          </button>
        {/if}
      </div>

      {#if batchMode}
        <form class="batch-dest-form" onsubmit={submitBatchTransfer}>
          <label for={`${uid}-batch-dest`}>
            {batchMode === "copy" ? "Copy selected to folder" : "Move selected to folder"}
          </label>
          <div class="inline-form-row">
            <input
              id={`${uid}-batch-dest`}
              type="text"
              bind:value={batchDest}
              disabled={busy}
              placeholder={currentPath}
              autocomplete="off"
            />
            <button type="submit" class="primary compact-btn" disabled={busy}>
              {batchMode === "copy" ? "Copy here" : "Move here"}
            </button>
            <button type="button" class="compact-btn" disabled={busy} onclick={() => { batchMode = null; }}>
              Cancel
            </button>
          </div>
        </form>
      {/if}
    </div>
</div>
{/if}
