<script lang="ts">
  import type { SortField, SortDir } from "./files-types.ts";

  let { count, busy, selecting, sortField, sortDir, onSortColumn, onToggle }: {
    count: number;
    busy: boolean;
    selecting: boolean;
    sortField: SortField;
    sortDir: SortDir;
    onSortColumn?: (field: SortField) => void;
    onToggle: () => void;
  } = $props();

  const labels = { name: "Name", mtime: "Date", kind: "Kind", size: "Size" };
</script>

<div class="touch-list-tools">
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
  <button type="button" class="touch-select" disabled={busy} onclick={onToggle}>{selecting ? "Done" : "Select"}</button>
</div>
