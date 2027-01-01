<script lang="ts">
  import FilesTouchListTools from "./FilesTouchListTools.svelte";
  import FilesSortHeader from "./FilesSortHeader.svelte";
  import { untrack } from "svelte";
  import { touchGlyphs } from "./files-touch-glyphs.ts";
  import { listViewport } from "./finder-list-window.svelte.ts";
  import { bytes } from "../format.ts";
  import FilesEntryLabel from "./FilesEntryLabel.svelte";
  import { entryKindLabel, formatMtime, visibleFileSelection } from "./files-meta.ts";
  import { finderDisclosure } from "./finder-disclosure.svelte.ts";
  import type { BranchRow } from "./files-branches.ts";
  import type { ListProps } from "./files-list-props.ts";
  import { validateListedName } from "./files-path-utils.ts";
  import { focusEntryAction } from "./files-entry-focus.ts";
  import FilesEntryMenu from "./FilesEntryMenu.svelte";

  let {
    entries, details = false, listing, dirPath, busy, variant, uid, selectedName, selectedNames, previewName, previewPath,
    openMenuName, renamingName, renameDraft = $bindable(""), confirmDeleteName,
    sortField = "name", sortDir = "asc", showHidden = false, onNavigatePath, onPreviewPath,
    onSortColumn, onSelectNames, onToggleSelect, onActivate, onPreview, onToggleMenu,
    onCloseMenu, onStartRename, onSubmitRename, onCancelRename, onCopyPath, onZipEntry,
    onStartDelete, onConfirmDelete, onCancelDelete,
  }: ListProps = $props();

  let listEl = $state<HTMLUListElement>();
  let tableWidth = $state(0), clientWidth = $state(0);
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
  const list = listViewport(() => listEl, () => entries, () => rows, () => dirPath);
  $effect(() => {
    const current = outline, path = previewPath;
    untrack(() => current?.previewChanged(path, rows, list.focus));
  });

  function activate(row: BranchRow, event?: MouseEvent) {
    if (row.depth) {
      onSelectNames([]);
      outline?.activateChild(row, event, row.entry.kind === "dir" ? onNavigatePath : path => onPreviewPath?.(path, row.entry));
    } else {
      outline?.clear();
      if (selecting && !event?.shiftKey) onToggleSelect(row.entry.name);
      else onActivate(row.entry, event);
    }
  }

  const sortArrow = (field: "name" | "size" | "mtime" | "kind") =>
    (sortField === field ? (sortDir === "asc" ? " ▲" : " ▼") : "");
</script>

<div class="finder-table-shell" class:is-finder-table={isFinder} class:finder-details={details} class:is-explorer-table={variant === "explorer"} class:has-selection={hasAnySelected}
  bind:offsetWidth={tableWidth} bind:clientWidth={clientWidth}
  style:--finder-gutter={isFinder ? (tableWidth - clientWidth) + "px" : undefined}>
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
  <ul class="entry-list" data-view-mode={details ? "details" : "list"} data-windowed={list.windowed ? "true" : "false"} bind:this={listEl}
    style:padding-top={`${list.padTop}px`} style:padding-bottom={`${list.padBottom}px`}>
    {#each list.mounted as row, index (row.fullPath)}
      {const position = $derived(list.start + index)}
      {const arrow = (e: KeyboardEvent) => outline?.arrow(e, row, position, rows, onSelectNames, list.focus)}
      {const entry = $derived(row.entry)}
      {const root = $derived(row.depth === 0)}
      {const disclose = $derived(outline && entry.kind === "dir" && !validateListedName(entry.name))}
      {const expanded = $derived(outline?.expanded.has(row.fullPath) ?? false)}
      {const note = $derived(expanded && outline?.status(row.fullPath, showHidden))}
      {const previewed = $derived(outline && previewPath ? previewPath === row.fullPath : previewName === entry.name)}
      {const isRowSelected = $derived(root ? selectedNames.has(entry.name) || (!selecting && !hasAnySelected && !outline?.active
        && (selectedName === entry.name || previewed)) : !hasAnySelected && outline?.active === row.fullPath)}
      <li
        class="entry-item"
        class:finder-stripe={isFinder && position % 2 === 0}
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
        oncontextmenu={root ? (e) => { e.preventDefault(); onToggleMenu(entry.name); } : undefined}
      >
        {#if root && (!ios || selecting) && !details}
          <label class="file-selection">
            <input type="checkbox" class="entry-check" aria-label={`Select ${entry.name}`}
              checked={selectedNames.has(entry.name)} disabled={busy} onchange={() => { outline?.clear(); onToggleSelect(entry.name); }} />
          </label>
        {/if}
        {#if disclose && outline && !(root && renamingName === entry.name)}
          <button type="button" class="finder-chevron" disabled={busy} aria-expanded={expanded}
            aria-label={`${expanded ? "Collapse" : "Expand"} ${entry.name}`}
            onkeydown={arrow} onclick={() => outline?.toggle(row.fullPath)}>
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
            onkeydown={arrow} onclick={(e) => activate(row, e)}>
            <span class="entry-name" data-drag-handle>
              <FilesEntryLabel {entry} folder={row.folder} thumbnails={isFinder || ios} />
              {#if note}<span class="finder-note" role="status">{note}</span>{/if}
              {#if ios}
                <span class="touch-detail" title={entry.mtime ? formatMtime(entry.mtime) : undefined}>
                  <span>{entryKindLabel(entry)}</span>
                  {#if entry.kind === "file"}<span>{bytes(entry.size)}</span>{/if}
                  {#if entry.mtime}<span>{formatMtime(entry.mtime).split(" ")[0]}</span>{/if}
                </span>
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
        <div class="entry-actions">
          {#if root}
            {#if confirmDeleteName === entry.name}
              <button type="button" class="compact-btn danger" disabled={busy} onclick={() => onConfirmDelete(entry.name)}>Confirm delete</button>
              <button type="button" class="compact-btn" disabled={busy} use:focusEntryAction={onCancelDelete} onclick={onCancelDelete}>Cancel</button>
            {:else}
              <FilesEntryMenu {entry} {dirPath} {busy} open={openMenuName === entry.name}
                selection={details ? { checked: selectedNames.has(entry.name), toggle: () => onToggleSelect(entry.name) } : undefined}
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
          {:else}
            {const directory = $derived(entry.kind === "dir")}
            {const label = $derived((directory ? "Open folder " : "Preview ") + row.fullPath)}
            <button type="button" class="entry-menu-btn finder-child-action" disabled={busy}
              title={label} aria-label={label} onkeydown={arrow} onclick={() => activate(row)}>
              <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" fill="none" stroke-width="1.75" aria-hidden="true">
                <path d={directory ? touchGlyphs.jump : touchGlyphs.preview} />
              </svg>
            </button>
          {/if}
        </div>
      </li>
    {/each}
  </ul>
</div>
