<script lang="ts">
  import { tick } from "svelte";
  import type { SortField, SortDir } from "./files-types.ts";

  let { count, busy, selecting, sortField, sortDir, onSortColumn, onToggle,
    selectedCount = 0, onSelectAll, onSelectNames }: {
    count: number;
    busy: boolean;
    selecting: boolean;
    sortField: SortField;
    sortDir: SortDir;
    onSortColumn?: (field: SortField) => void;
    onToggle: () => void;
    selectedCount?: number;
    onSelectAll?: () => void;
    onSelectNames?: (names: string[]) => void;
  } = $props();

  const labels = { name: "Name", mtime: "Date", kind: "Kind", size: "Size" };
  let all = $state<HTMLButtonElement>(), clear = $state<HTMLButtonElement>();

  async function select(event: MouseEvent, every: boolean) {
    if (every) onSelectAll?.();
    else onSelectNames?.([]);
    // One of these controls becomes disabled when the selection changes.
    if (event.detail !== 0) return;
    await tick();
    (every ? clear : all)?.focus({ preventScroll: true });
  }
</script>

<div class={["touch-list-tools", { selecting }]}>
  {#if selecting && onSelectAll && onSelectNames}
    <span class="batch-count" aria-live="polite" aria-atomic="true">{selectedCount} selected</span>
    <button type="button" bind:this={all} disabled={busy || selectedCount === count}
      onclick={(event) => select(event, true)}>Select all</button>
    <button type="button" bind:this={clear} disabled={busy || !selectedCount}
      onclick={(event) => select(event, false)}>Clear</button>
  {:else}
    <span>{count} {count === 1 ? "item" : "items"}</span>
    {#if onSortColumn}
      <button type="button" class="touch-sort" disabled={busy}
        aria-label={`Sort by ${labels[sortField]} ${sortDir === "asc" ? "descending" : "ascending"}`}
        onclick={() => onSortColumn?.(sortField)}>
        {labels[sortField]}
        <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" aria-hidden="true">
          <path d={sortDir === "asc" ? "M3 11l5-5 5 5" : "M3 5l5 5 5-5"} />
        </svg>
      </button>
    {/if}
  {/if}
  <button type="button" class="touch-select" disabled={busy} onclick={onToggle}>{selecting ? "Done" : "Select"}</button>
</div>
