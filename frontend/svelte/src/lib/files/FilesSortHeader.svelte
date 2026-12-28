<script lang="ts">
  import type { SortDir, SortField } from "./files-meta.ts";

  let { sortField, sortDir, onSortColumn }: {
    sortField?: SortField;
    sortDir?: SortDir;
    onSortColumn?: (field: SortField) => void;
  } = $props();

  const finderColumns = [
    ["name", "Name", "is-name"], ["mtime", "Date Modified", "is-date"],
    ["size", "Size", "is-size"], ["kind", "Kind", "is-kind"],
  ] as const;
</script>

<div class="finder-list-head" role="group" aria-label="Sort files">
  {#each finderColumns as [field, label, column]}
    {@const active = sortField === field}
    <button type="button" class="finder-col-btn {column}" class:is-sorted={active}
      aria-label={active ? `${label}, sorted ${sortDir === "asc" ? "ascending" : "descending"}` : label}
      onclick={() => onSortColumn?.(field)}>
      {label}{#if active}<span class="sort-direction" class:descending={sortDir === "desc"} aria-hidden="true">{sortDir === "asc" ? " ▲" : " ▼"}</span>{/if}
    </button>
  {/each}
</div>
