<script lang="ts">
  import { tick } from "svelte";
  import { touchGlyphs } from "./files-touch-glyphs.ts";
  import "./files-touch-selection.css";

  let {
    uid,
    currentPath,
    busy,
    totalCount,
    selectionMode = false,
    listSelection = false,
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
    selectionMode?: boolean;
    listSelection?: boolean;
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
  let showActions = $derived(!selectionMode || !confirmBatchDelete);

  // Rows must not move between the two clicks of a double click, so the bar waits out that window.
  let shown = $state(false);
  $effect(() => {
    if (selectedCount === 0) { shown = false; return; }
    // iOS selects in an explicit mode. It does not wait for a second click.
    if (selectionMode) { shown = true; return; }
    const timer = setTimeout(() => { shown = true; }, 500);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    // A confirmation belongs to the exact selection, even after a filter changes.
    void selection;
    confirmBatchDelete = false;
    if (selectedCount === 0) batchMode = null;
  });

  let deleteTrigger = $state<HTMLButtonElement>();
  let transferTrigger: HTMLButtonElement;

  function focusBatchField(node: HTMLButtonElement | HTMLInputElement) {
    if (!selectionMode) return;
    const panel = node.closest<HTMLElement>("[data-batch-bar]");
    const remove = node instanceof HTMLButtonElement;
    function cancel(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || busy) return;
      event.preventDefault();
      event.stopPropagation();
      confirmBatchDelete = false;
      batchMode = null;
    }
    panel?.addEventListener("keydown", cancel);
    node.focus();
    return () => {
      panel?.removeEventListener("keydown", cancel);
      void tick().then(() => {
        if (panel?.isConnected && document.activeElement === document.body) {
          (remove ? deleteTrigger : transferTrigger)?.focus({ preventScroll: true });
        }
      });
    };
  }

  function openBatchTransfer(mode: "copy" | "move", trigger: HTMLButtonElement) {
    transferTrigger = trigger;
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

{#snippet action(glyph: keyof typeof touchGlyphs, label: string)}
  {#if selectionMode}
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.75"
      stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={touchGlyphs[glyph]} /></svg>
  {/if}
  <span>{label}</span>
{/snippet}

{#snippet park()}
  {#if onParkSelected}
    <button type="button" class="compact-btn" disabled={busy} title="Park" onclick={onParkSelected}>{@render action("shelf", "Park")}</button>
  {/if}
{/snippet}

{#if shown && selectedCount > 0}
  <div class="files-controls-wrap has-selection">
    <div class="batch-bar" role="region" aria-label="Selected items actions" data-batch-bar>
      {#if !listSelection}<span class="batch-count" aria-live="polite" aria-atomic="true">{selectedCount} selected</span>{/if}
      <div class="batch-actions">
        {#if !listSelection && selectedCount < totalCount}
          <button type="button" class="compact-btn" disabled={busy} onclick={onSelectAll}>Select all</button>
        {/if}
        {#if !listSelection}<button type="button" class="compact-btn" disabled={busy} onclick={onClearSelection}>Clear</button>{/if}
        <div class={["batch-operations", { confirming: confirmBatchDelete }]}>
          {#if showActions}
            <div class="batch-group">
              <button type="button" class={["compact-btn", { primary: batchMode === "copy" }]} aria-expanded={batchMode === "copy"} title="Copy" disabled={busy} onclick={(e) => openBatchTransfer("copy", e.currentTarget)}>
                {@render action("copy", "Copy")}
              </button>
              <button type="button" class={["compact-btn", { primary: batchMode === "move" }]} aria-expanded={batchMode === "move"} title="Move" disabled={busy} onclick={(e) => openBatchTransfer("move", e.currentTarget)}>
                {@render action("transfer", "Move")}
              </button>
              {#if selectedCount > 1}{@render park()}{/if}
            </div>
          {/if}
          <div class="batch-group">
            {#if showActions}
              {#if selectedCount === 1}{@render park()}{/if}
              {#if onOpenBatchRename && selectedCount >= 2}
                <button type="button" class="compact-btn" disabled={busy} aria-label="Batch rename" title="Batch rename" onclick={onOpenBatchRename}>
                  {@render action("rename", selectionMode ? "Rename" : "Batch rename")}
                </button>
              {/if}
              <button type="button" class="compact-btn" disabled={busy} title="Zip" onclick={onBatchZip}>{@render action("zip", "Zip")}</button>
            {/if}
            {#if confirmBatchDelete}
              <button type="button" class="compact-btn danger" disabled={busy}
                onclick={() => { confirmBatchDelete = false; onBatchDelete(); }}
              >
                Confirm delete ({selectedCount})
              </button>
              <button type="button" class="compact-btn" disabled={busy} {@attach focusBatchField} onclick={() => { confirmBatchDelete = false; }}>
                Cancel
              </button>
            {:else}
              <button type="button" class="compact-btn danger" disabled={busy}
                bind:this={deleteTrigger} title="Delete" aria-label={`Delete (${selectedCount})`}
                onclick={() => { batchMode = null; confirmBatchDelete = true; }}
              >
                {@render action("delete", selectionMode ? "Delete" : `Delete (${selectedCount})`)}
              </button>
            {/if}
          </div>
        </div>
      </div>

      {#if batchMode}
        <form class="batch-dest-form" onsubmit={submitBatchTransfer}>
          <label for={`${uid}-batch-dest`}>
            {batchMode === "copy" ? "Copy selected to folder" : "Move selected to folder"}
          </label>
          <div class="inline-form-row">
            <input id={`${uid}-batch-dest`} type="text" bind:value={batchDest} {@attach focusBatchField}
              disabled={busy} placeholder={currentPath} autocomplete="off" />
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

<style>
  .batch-operations, .batch-group { display: contents; }
</style>
