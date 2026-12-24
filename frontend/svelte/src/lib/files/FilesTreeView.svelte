<script lang="ts">
  import { bytes } from "../format.ts";
  import { listDirectory, type FsEntryMeta } from "./files-api.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { entryBadgeText, entryKindLabel, filterAndSortEntries, formatMtime, type SortDir, type SortField } from "./files-meta.ts";
  import { pickAction } from "../shell/pick-gesture.ts";
  import { joinFsPath } from "./files-path-utils.ts";

  type FlatTreeRow = {
    entry: FsEntryMeta;
    parentPath: string;
    fullPath: string;
    depth: number;
  };

  let {
    entries,
    dirPath,
    busy,
    selectedName,
    selectedNames,
    previewName,
    showHidden,
    sortField,
    sortDir,
    onSortColumn,
    onActivate,
    onNavigatePath,
    onPreviewPath,
    onSelectNames,
    tapOpens = false,
  }: {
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
    onPreviewPath: (fullPath: string) => void;
    onSelectNames: (names: string[]) => void;
    tapOpens?: boolean;
  } = $props();

  let expanded = $state<Record<string, boolean>>({});
  let childrenMap = $state<Record<string, FsEntryMeta[]>>({});
  let loadingMap = $state<Record<string, boolean>>({});
  let errorMap = $state<Record<string, string>>({});
  let activePath = $state<string | null>(null);
  let activeController: AbortController | undefined;

  $effect(() => {
    void dirPath;
    activeController?.abort();
    expanded = {};
    childrenMap = {};
    loadingMap = {};
    errorMap = {};
    activePath = null;
  });

  async function toggleExpand(fullPath: string) {
    if (expanded[fullPath]) {
      const next = { ...expanded };
      delete next[fullPath];
      expanded = next;
      return;
    }
    expanded = { ...expanded, [fullPath]: true };
    if (childrenMap[fullPath]) return;
    loadingMap = { ...loadingMap, [fullPath]: true };
    const nextErr = { ...errorMap };
    delete nextErr[fullPath];
    errorMap = nextErr;
    const ctrl = new AbortController();
    activeController = ctrl;
    try {
      const listing = await listDirectory(fullPath, ctrl.signal);
      if (ctrl.signal.aborted) return;
      childrenMap = { ...childrenMap, [fullPath]: listing.entries };
    } catch {
      if (ctrl.signal.aborted) return;
      errorMap = { ...errorMap, [fullPath]: "Could not expand folder" };
    } finally {
      const nextLoad = { ...loadingMap };
      delete nextLoad[fullPath];
      loadingMap = nextLoad;
    }
  }

  let rows = $derived.by(() => {
    const out: FlatTreeRow[] = [];
    const walk = (items: readonly FsEntryMeta[], parent: string, depth: number) => {
      for (const entry of items) {
        const fullPath = joinFsPath(parent, entry.name);
        out.push({ entry, parentPath: parent, fullPath, depth });
        if (entry.kind === "dir" && expanded[fullPath] && depth < 5) {
          const kids = childrenMap[fullPath];
          if (kids && kids.length > 0) {
            const sorted = filterAndSortEntries(kids, { query: "", showHidden, sort: { field: sortField, dir: sortDir } });
            walk(sorted, fullPath, depth + 1);
          }
        }
      }
    };
    walk(entries, dirPath, 0);
    return out;
  });

  function handleRowClick(row: FlatTreeRow, event: MouseEvent) {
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
    else onPreviewPath(row.fullPath);
  }

  const sortArrow = (field: SortField) => (sortField === field ? (sortDir === "asc" ? " ▲" : " ▼") : "");
</script>

<div class="finder-table-shell" data-view-mode="tree">
  <div class="finder-list-head" role="group" aria-label="Sort files">
    <button type="button" class="finder-col-btn is-name" onclick={() => onSortColumn("name")}>Name{sortArrow("name")}</button>
    <button type="button" class="finder-col-btn is-date" onclick={() => onSortColumn("mtime")}>Date Modified{sortArrow("mtime")}</button>
    <button type="button" class="finder-col-btn is-size" onclick={() => onSortColumn("size")}>Size{sortArrow("size")}</button>
    <button type="button" class="finder-col-btn is-kind" onclick={() => onSortColumn("kind")}>Kind{sortArrow("kind")}</button>
  </div>
  <ul class="entry-list finder-tree-list" role="tree" aria-label="Folder tree">
    {#each rows as row (row.fullPath)}
      {@const visual = entryVisualFor(row.entry)}
      {@const isSelected = (row.depth > 0 && activePath === row.fullPath) || (row.depth === 0 && (selectedNames.has(row.entry.name) || (selectedNames.size === 0 && !activePath && (selectedName === row.entry.name || previewName === row.entry.name))))}
      {@const isExpanded = Boolean(expanded[row.fullPath])}
      {@const isLoading = Boolean(loadingMap[row.fullPath])}
      <li class="entry-item tree-item" class:selected={isSelected} role="treeitem" aria-selected={isSelected} aria-expanded={row.entry.kind === "dir" ? isExpanded : undefined}
        draggable={!busy} data-entry-row={row.depth === 0 ? row.entry.name : undefined} data-entry-name={row.entry.name} data-entry-dir={row.parentPath} data-entry-kind={row.entry.kind}
        data-drop-dir={row.entry.kind === "dir" ? row.fullPath : undefined}>
        <div class="tree-row-grid" style:--tree-depth={row.depth}>
          <div class="tree-name-cell">
            {#if row.entry.kind === "dir"}
              <button
                type="button"
                class="tree-twist"
                class:is-open={isExpanded}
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
              onclick={(e) => handleRowClick(row, e)}
            >
              <span class="tree-drag" data-drag-handle>
              {#if visual.kind === "folder"}
                <svg class="folder-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
              {:else if visual.kind === "image" || visual.kind === "audio" || visual.kind === "video"}
                <span class="list-media-dot" style:background={visual.gradient} aria-hidden="true"></span>
              {:else}
                <span class="doc-card" aria-hidden="true">
                  <span class="doc-card-ext" style:--badge-color={visual.color}>{visual.badge || entryBadgeText(row.entry)}</span>
                </span>
              {/if}
              <span class="entry-label">{row.entry.name}</span>
              </span>
              {#if isLoading}<span class="tree-meta-note">Loading...</span>{/if}
              {#if errorMap[row.fullPath]}<span class="tree-meta-err">{errorMap[row.fullPath]}</span>{/if}
            </button>
          </div>
          <span class="finder-cell-date">{row.entry.mtime ? formatMtime(row.entry.mtime) : "-"}</span>
          <span class="finder-cell-size">{row.entry.kind === "file" ? bytes(row.entry.size) : "-"}</span>
          <span class="finder-cell-kind">{entryKindLabel(row.entry)}</span>
        </div>
      </li>
    {/each}
  </ul>
</div>
