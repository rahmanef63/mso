<script lang="ts">
  import FilesSortHeader from "./FilesSortHeader.svelte";
  import { bytes } from "../format.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import FilesEntryLabel from "./FilesEntryLabel.svelte";
  import { entryKindLabel, filterAndSortEntries, formatMtime, type SortDir, type SortField } from "./files-meta.ts";
  import { pickAction } from "../shell/pick-gesture.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import { SvelteSet } from "svelte/reactivity";
  import { folderBranches, type BranchRow } from "./files-branches.ts";
  import FilesColumns from "./FilesColumns.svelte";

  let {
    entries, columns = false, variant, dirPath, busy, selectedName, selectedNames, previewName,
    showHidden, sortField, sortDir, onSortColumn, onActivate, onNavigatePath, onPreviewPath,
    onSelectNames, tapOpens = false,
  }: {
    columns?: boolean;
    variant?: FilesPresentation;
    entries: readonly FsEntryMeta[];
    dirPath: string;
    busy: boolean;
    selectedName: string | null;
    selectedNames: ReadonlySet<string>;
    previewName: string | null;
    showHidden: boolean;
    sortField: SortField;
    sortDir: SortDir;
    onSortColumn: (field: SortField) => void;
    onActivate: (entry: FsEntryMeta, event?: MouseEvent) => void;
    onNavigatePath: (path: string) => void;
    onPreviewPath: (fullPath: string, entry: FsEntryMeta) => void;
    onSelectNames: (names: string[]) => void;
    tapOpens?: boolean;
  } = $props();

  const apple = $derived(variant === "finder" || variant === "ios-files");
  const branches = $derived(folderBranches(dirPath));
  const expanded = new SvelteSet<string>();
  let activePath = $state<string | null>(null);
  let tree = $state<HTMLUListElement>();
  let tableWidth = $state(0), clientWidth = $state(0);

  $effect(() => {
    const current = branches;
    expanded.clear();
    activePath = null;
    return current.dispose;
  });

  function rowsFor(path: string, depth: number) {
    const items = depth === 0 ? entries : filterAndSortEntries(branches.folders.get(path)?.entries ?? [],
      { showHidden, sort: { field: sortField, dir: sortDir } });
    return branches.rows(path, items, depth);
  }

  const rows = $derived.by(() => {
    const result: BranchRow[] = [];
    function walk(path: string, depth: number) {
      for (const row of rowsFor(path, depth)) {
        result.push(row);
        if (row.entry.kind === "dir" && expanded.has(row.fullPath) && (apple || depth < 5)) walk(row.fullPath, depth + 1);
      }
    }
    walk(dirPath, 0);
    return result;
  });

  function toggleExpand(path: string) {
    if (busy || expanded.delete(path)) return;
    expanded.add(path);
    void branches.load(path);
  }

  function treeKey(event: KeyboardEvent, row: BranchRow, index: number) {
    if (!apple || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    let target = index;
    if (event.key === "ArrowDown") target++;
    else if (event.key === "ArrowUp") target--;
    else if (event.key === "Home") target = 0;
    else if (event.key === "End") target = rows.length - 1;
    else if (event.key === "ArrowRight" && row.entry.kind === "dir") {
      if (!expanded.has(row.fullPath)) toggleExpand(row.fullPath);
      else if (rows[index + 1]?.parentPath === row.fullPath) target++;
    } else if (event.key === "ArrowLeft") {
      if (expanded.has(row.fullPath)) toggleExpand(row.fullPath);
      else target = rows.findIndex(item => item.fullPath === row.parentPath);
    } else return;
    event.preventDefault();
    if (target !== index) tree?.children[target]?.querySelector<HTMLElement>(".tree-open-btn")?.focus();
  }

  function selected(row: BranchRow) {
    const name = row.entry.name;
    return row.depth ? activePath === row.fullPath : selectedNames.has(name)
      || (!selectedNames.size && !activePath && (selectedName === name || previewName === name));
  }

  function handleRowClick(row: BranchRow, event: MouseEvent) {
    const again = activePath === row.fullPath;
    if (row.depth === 0) {
      activePath = null;
      onActivate(row.entry, event);
      return;
    }
    activePath = row.fullPath;
    onSelectNames([]);
    if (pickAction(event, { tapOpens, again }) !== "open") return;
    if (row.entry.kind === "dir") onNavigatePath(row.fullPath);
    else onPreviewPath(row.fullPath, row.entry);
  }
</script>

{#if columns && apple}
  {#key dirPath}
    <FilesColumns root={dirPath} {branches} {rowsFor} {busy} {selected}
      activate={handleRowClick} {onNavigatePath} onSelectNames={(names) => { activePath = null; onSelectNames(names); }} />
  {/key}
{:else}
<div class="finder-table-shell" class:is-finder-table={variant === "finder"} data-view-mode="tree"
  bind:offsetWidth={tableWidth} bind:clientWidth={clientWidth}
  style:--finder-gutter={variant === "finder" ? (tableWidth - clientWidth) + "px" : undefined}>
  <FilesSortHeader {sortField} {sortDir} {onSortColumn} />
  <ul class="entry-list finder-tree-list" bind:this={tree} role="tree" aria-multiselectable="true" aria-label="Folder tree">
    {#each rows as row, index (row.fullPath)}
      {@const isSelected = selected(row)}
      {@const isExpanded = expanded.has(row.fullPath)}
      {@const status = isExpanded ? branches.folders.get(row.fullPath)?.status : undefined}
      <li aria-level={row.depth + 1} aria-busy={status === "loading"} class="entry-item tree-item" class:finder-stripe={variant === "finder" && index % 2 === 0} class:selected={isSelected} role="treeitem" aria-selected={isSelected} aria-expanded={row.entry.kind === "dir" ? isExpanded : undefined}
        draggable={!busy} data-entry-row={row.depth === 0 ? row.entry.name : undefined} data-entry-name={row.entry.name} data-entry-dir={row.parentPath} data-entry-kind={row.entry.kind}
        data-drop-dir={row.entry.kind === "dir" ? row.fullPath : row.parentPath}>
        <div class="tree-row-grid" style:--tree-depth={row.depth}>
          <div class="tree-name-cell">
            {#if row.entry.kind === "dir"}
              <button
                type="button"
                class="tree-twist"
                class:is-open={isExpanded} disabled={busy} aria-expanded={isExpanded}
                onkeydown={(event) => treeKey(event, row, index)}
                aria-label={isExpanded ? `Collapse ${row.entry.name}` : `Expand ${row.entry.name}`}
                onclick={(e) => { e.stopPropagation(); void toggleExpand(row.fullPath); }}
              >
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
              </button>
            {:else}
              <span class="tree-twist-spacer" aria-hidden="true"></span>
            {/if}
            <button
              type="button"
              class="entry-row tree-open-btn"
              class:is-dir={row.entry.kind === "dir"}
              class:selected={isSelected}
              disabled={busy}
              data-entry-open={row.depth === 0 ? row.entry.name : undefined}
              title={row.entry.name} onkeydown={(event) => treeKey(event, row, index)}
              onclick={(e) => handleRowClick(row, e)}
            >
              <span class="tree-drag" data-drag-handle>
                <FilesEntryLabel entry={row.entry} folder={row.folder} thumbnails={apple} />
              </span>
            </button>
          </div>
          <span class="finder-cell-date">{row.entry.mtime ? formatMtime(row.entry.mtime) : "-"}</span>
          <span class="finder-cell-size">{row.entry.kind === "file" ? bytes(row.entry.size) : "-"}</span>
          <span class="finder-cell-kind">{entryKindLabel(row.entry)}</span>
        </div>
        {#if status === "loading" || status === "error"}
          <span class="tree-status" role="status">{status === "loading" ? "Loading folder…" : "Could not expand folder"}</span>
        {/if}
      </li>
    {/each}
  </ul>
</div>
{/if}
