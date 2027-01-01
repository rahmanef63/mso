<script lang="ts">
  import FilesTouchListTools from "./FilesTouchListTools.svelte";
  import FilesSortHeader from "./FilesSortHeader.svelte";
  import { untrack } from "svelte";
  import { bytes } from "../format.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import FilesEntryLabel from "./FilesEntryLabel.svelte";
  import { entryKindLabel, formatMtime, visibleFileSelection } from "./files-meta.ts";
  import { finderDisclosure } from "./finder-disclosure.svelte.ts";
  import type { BranchRow } from "./files-branches.ts";
  import type { ListProps } from "./files-list-props.ts";
  import { joinFsPath, validateListedName } from "./files-path-utils.ts";
  import { focusEntryAction } from "./files-entry-focus.ts";
  import { thumbnailFolder } from "./FileThumbnail.svelte";
  import FilesEntryMenu from "./FilesEntryMenu.svelte";
  import {
    LIST_WINDOW_THRESHOLD, isScrolledToBottom, rebaseToPitch, scrollMetrics, scrollToBottom,
    visibleRange, watchScroll,
    type ScrollMetrics,
  } from "./files-window.ts";

  let {
    entries, listing, dirPath, busy, variant, uid, selectedName, selectedNames, previewName,
    openMenuName, renamingName, renameDraft = $bindable(""), confirmDeleteName,
    sortField = "name", sortDir = "asc", showHidden = false, onNavigatePath, onPreviewPath,
    onSortColumn, onSelectNames, onToggleSelect, onActivate, onPreview, onToggleMenu,
    onCloseMenu, onStartRename, onSubmitRename, onCancelRename, onCopyPath, onZipEntry,
    onStartDelete, onConfirmDelete, onCancelDelete,
  }: ListProps = $props();

  // Row height fallback for the list before the first row is measured.
  const ROW_H_FALLBACK = 38;

  let folder = $derived(thumbnailFolder(dirPath));
  let listEl = $state<HTMLUListElement | undefined>(undefined);
  let rowH = $state(ROW_H_FALLBACK);
  let metrics = $state<ScrollMetrics>({ scrollTop: 0, viewportH: 0 });
  let isFinder = $derived(variant === "finder");
  let hasAnySelected = $derived(selectedNames.size > 0);

  let ios = $derived(variant === "ios-files");
  let selectPath = $state<string | null>(null);
  let selecting = $derived(ios && (selectPath === dirPath || hasAnySelected));
  function toggleSelectionMode() {
    if (selecting) {
      selectPath = null;
      onSelectNames([]);
    } else selectPath = dirPath;
  }

  // Reading the parent snapshot props directly here would rebuild the tree
  // every time the controller emits a preview or a status message.
  const snapshot = $derived(listing);
  const rootPath = $derived(isFinder && onNavigatePath && onPreviewPath ? dirPath : null);
  const outline = $derived.by(() => {
    void snapshot;
    return rootPath === null ? null : finderDisclosure(rootPath);
  });
  $effect(() => outline?.dispose);
  const rows = $derived(outline?.expanded.size ? outline.rows(entries, showHidden, { field: sortField, dir: sortDir }) : null);
  const count = $derived(rows?.length ?? entries.length);
  const windowed = $derived(count > LIST_WINDOW_THRESHOLD);
  const range = $derived(windowed
    ? visibleRange({ scrollTop: metrics.scrollTop, viewportH: metrics.viewportH, rowH, count })
    : { start: 0, end: count, offsetTop: 0, totalHeight: 0 });
  // Keep the flat path cheap. Allocate metadata only for mounted entries until a folder opens.
  const mounted = $derived(rows?.slice(range.start, range.end) ?? entries.slice(range.start, range.end)
    .map(entry => ({ entry, depth: 0, parentPath: dirPath, fullPath: joinFsPath(dirPath, entry.name), folder })));

  function activate(row: BranchRow, event: MouseEvent) {
    if (row.depth) {
      onSelectNames([]);
      outline?.activateChild(row, event, row.entry.kind === "dir" ? onNavigatePath : path => onPreviewPath?.(path, row.entry));
    } else {
      outline?.clear();
      if (selecting && !event.shiftKey) onToggleSelect(row.entry.name);
      else onActivate(row.entry, event);
    }
  }

  let padTop = $derived(windowed ? range.start * rowH : 0);
  let padBottom = $derived(windowed ? Math.max(0, range.totalHeight - range.end * rowH) : 0);

  function sync() {
    const el = listEl;
    if (!el) return;
    const rows = el.querySelectorAll(".entry-item");
    const pinnedToBottom = isScrolledToBottom(el);
    if (rows.length >= 2) {
      const first = rows[0].getBoundingClientRect().top;
      const last = rows[rows.length - 1].getBoundingClientRect().top;
      const measured = (last - first) / (rows.length - 1);
      if (measured > 0 && Math.abs(measured - rowH) > 0.5) {
        rebaseToPitch(el, rowH, measured);
        rowH = measured;
      }
    }
    metrics = scrollMetrics(el);
    if (pinnedToBottom) scrollToBottom(el);
  }

  $effect(() => {
    void count;
    void entries;
    if (!windowed || !listEl) return;
    return watchScroll(listEl, () => untrack(sync));
  });

  function handleContextMenu(event: MouseEvent, entry: FsEntryMeta) {
    event.preventDefault();
    onToggleMenu(entry.name);
  }

  const sortArrow = (field: "name" | "size" | "mtime" | "kind") =>
    (sortField === field ? (sortDir === "asc" ? " ▲" : " ▼") : "");
</script>

<div class="finder-table-shell" class:is-finder-table={isFinder} class:is-explorer-table={variant === "explorer"} class:has-selection={hasAnySelected}>
  {#if variant === "explorer"}
    <div class="finder-list-head" role="group" aria-label="Sort files">
      <span class="finder-col-check" aria-hidden="true"></span>
      <button type="button" class="finder-col-btn is-name" onclick={() => onSortColumn?.("name")}>Name{sortArrow("name")}</button>
      <button type="button" class="finder-col-btn is-date" onclick={() => onSortColumn?.("mtime")}>Date modified{sortArrow("mtime")}</button>
      <button type="button" class="finder-col-btn is-kind" onclick={() => onSortColumn?.("kind")}>Type{sortArrow("kind")}</button>
      <button type="button" class="finder-col-btn is-size" onclick={() => onSortColumn?.("size")}>Size{sortArrow("size")}</button>
    </div>
  {:else if ios}
    <FilesTouchListTools count={entries.length} {busy} {selecting} {sortField} {sortDir} {onSortColumn}
      {...{ selectedCount: visibleFileSelection(entries, selectedNames).size, onSelectNames,
        onSelectAll: () => onSelectNames(entries.map(entry => entry.name)) }} onToggle={toggleSelectionMode} />
  {:else if isFinder}
    <FilesSortHeader {sortField} {sortDir} {onSortColumn} />
  {/if}
  <ul
    class="entry-list"
    data-view-mode="list"
    data-windowed={windowed ? "true" : "false"}
    bind:this={listEl}
    style:padding-top={`${padTop}px`}
    style:padding-bottom={`${padBottom}px`}
  >
    {#each mounted as row, index (row.fullPath)}
      {const entry = $derived(row.entry)}
      {const root = $derived(row.depth === 0)}
      {const disclose = $derived(outline && entry.kind === "dir" && !validateListedName(entry.name))}
      {const expanded = $derived(outline?.expanded.has(row.fullPath) ?? false)}
      {const note = $derived(expanded && outline?.status(row.fullPath, showHidden))}
      {const isRowSelected = $derived(root ? selectedNames.has(entry.name) || (!selecting && !selectedNames.size && !outline?.active
        && (selectedName === entry.name || previewName === entry.name)) : !selectedNames.size && outline?.active === row.fullPath)}
      <li
        class="entry-item"
        class:finder-stripe={isFinder && (range.start + index) % 2 === 0}
        class:selected={isRowSelected}
        class:menu-open={root && (openMenuName === entry.name || confirmDeleteName === entry.name)}
        draggable={root && !busy && renamingName !== entry.name}
        data-entry-row={root ? entry.name : undefined}
        data-entry-dir={root ? dirPath : undefined}
        data-entry-kind={root ? entry.kind : undefined}
        data-finder-path={outline ? row.fullPath : undefined}
        data-finder-parent={row.depth ? row.parentPath : undefined}
        style:--finder-depth={outline ? row.depth : undefined}
        data-drop-dir={root && entry.kind === "dir" ? row.fullPath : undefined}
        oncontextmenu={root ? (e) => handleContextMenu(e, entry) : undefined}
      >
        {#if root && (!ios || selecting)}
          <label class="file-selection">
            <input type="checkbox" class="entry-check" aria-label={`Select ${entry.name}`}
              checked={selectedNames.has(entry.name)} disabled={busy} onchange={() => { outline?.clear(); onToggleSelect(entry.name); }} />
          </label>
        {/if}
        {#if disclose && outline && !(root && renamingName === entry.name)}
          <button type="button" class="finder-chevron" disabled={busy} aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`}
            onkeydown={(e) => outline?.arrow(e, row)} onclick={() => outline?.toggle(row.fullPath)}>
            <svg viewBox="0 0 9 20" aria-hidden="true"><path d={expanded ? "M1 8.5 4.5 12 8 8.5" : "M3 6.5 6.5 10 3 13.5"} /></svg>
          </button>
        {:else if outline}
          <span class="finder-chevron" aria-hidden="true"></span>
        {/if}
        {#if root && renamingName === entry.name}
          <form class="rename-inline-row" onsubmit={(e) => { e.preventDefault(); onSubmitRename(entry.name); }}>
            <label class="sr-only" for={`${uid}-rn-${entry.name}`}>Rename {entry.name}</label>
            <input id={`${uid}-rn-${entry.name}`} type="text" bind:value={renameDraft} disabled={busy} autocomplete="off" use:focusEntryAction={onCancelRename} />
            <button type="submit" class="compact-btn primary" disabled={busy}>Save</button>
            <button type="button" class="compact-btn" disabled={busy} onclick={onCancelRename}>Cancel</button>
          </form>
        {:else}
          <button type="button" class="entry-row" class:is-dir={entry.kind === "dir"} class:selected={isRowSelected} disabled={busy} title={entry.name} data-entry-open={root ? entry.name : undefined}
            aria-pressed={outline ? isRowSelected : selecting ? selectedNames.has(entry.name) : undefined}
            onkeydown={(e) => outline?.arrow(e, row)} onclick={(e) => activate(row, e)}>
            <span class="entry-name" data-drag-handle>
              <FilesEntryLabel {entry} folder={row.folder} thumbnails={isFinder || ios} />
              {#if note}<span class="finder-note" role="status">{note}</span>{/if}
              {#if ios}
                <span class="touch-detail" title={entry.mtime ? formatMtime(entry.mtime) : undefined}>{entryKindLabel(entry)}{entry.kind === "file" ? " · " + bytes(entry.size) : ""}{entry.mtime ? " · " + formatMtime(entry.mtime).split(" ")[0] : ""}</span>
              {/if}
            </span>
            {#if isFinder}
              <span class="finder-cell-date">{entry.mtime ? formatMtime(entry.mtime) : "-"}</span>
              <span class="finder-cell-size">{entry.kind === "file" ? bytes(entry.size) : "-"}</span>
              <span class="finder-cell-kind">{entryKindLabel(entry)}</span>
            {:else if !ios && variant !== "explorer"}
              <span class="entry-trailing">
                {#if entry.mtime}<span class="mtime-badge">{formatMtime(entry.mtime)}</span>{/if}
                {#if entry.kind === "file"}<span class="size-badge">{bytes(entry.size)}</span>{/if}
                <span class="kind-col-badge">{entryKindLabel(entry)}</span>
              </span>
            {/if}
          </button>
          {#if variant === "explorer" && renamingName !== entry.name}
            <span class="finder-cell-date">{entry.mtime ? formatMtime(entry.mtime) : "-"}</span>
            <span class="finder-cell-kind">{entryKindLabel(entry)}</span>
            <span class="finder-cell-size">{entry.kind === "file" ? bytes(entry.size) : "-"}</span>
          {/if}
        {/if}
        {#if root}
          <div class="entry-actions">
            {#if confirmDeleteName === entry.name}
              <button type="button" class="compact-btn danger" disabled={busy} onclick={() => onConfirmDelete(entry.name)}>Confirm delete</button>
              <button type="button" class="compact-btn" disabled={busy} use:focusEntryAction={onCancelDelete} onclick={onCancelDelete}>Cancel</button>
            {:else}
              <FilesEntryMenu
                {entry} {dirPath} {busy}
                open={openMenuName === entry.name}
                onToggle={() => onToggleMenu(entry.name)}
                onClose={onCloseMenu}
                onOpen={() => onActivate(entry)}
                onPreview={() => onPreview(entry)}
                onRename={() => onStartRename(entry.name)}
                onCopyPath={() => onCopyPath(entry.name)}
                onZip={() => onZipEntry(entry.name)}
                onDelete={() => onStartDelete(entry.name)}
              />
            {/if}
          </div>
        {/if}
      </li>
    {/each}
  </ul>
</div>
