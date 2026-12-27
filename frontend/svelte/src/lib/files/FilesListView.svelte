<script lang="ts">
  import { untrack } from "svelte";
  import { bytes } from "../format.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { entryBadgeText, entryKindLabel, formatMtime } from "./files-meta.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import { focusEntryAction } from "./files-entry-focus.ts";
  import FileThumbnail, { thumbnailFolder } from "./FileThumbnail.svelte";
  import FilesEntryMenu from "./FilesEntryMenu.svelte";
  import {
    LIST_WINDOW_THRESHOLD, isScrolledToBottom, rebaseToPitch, scrollMetrics, scrollToBottom,
    visibleRange, watchScroll,
    type ScrollMetrics,
  } from "./files-window.ts";

  let {
    entries,
    dirPath,
    busy,
    variant,
    uid,
    selectedName,
    selectedNames,
    previewName,
    openMenuName,
    renamingName,
    renameDraft = $bindable(""),
    confirmDeleteName,
    sortField = "name",
    sortDir = "asc",
    onSortColumn,
    onToggleSelect,
    onActivate,
    onPreview,
    onToggleMenu,
    onCloseMenu,
    onStartRename,
    onSubmitRename,
    onCancelRename,
    onCopyPath,
    onZipEntry,
    onStartDelete,
    onConfirmDelete,
    onCancelDelete,
  }: {
    entries: readonly FsEntryMeta[];
    dirPath: string;
    busy: boolean;
    variant: string;
    uid: string;
    selectedName: string | null;
    selectedNames: ReadonlySet<string>;
    previewName: string | null;
    openMenuName: string | null;
    renamingName: string | null;
    renameDraft: string;
    confirmDeleteName: string | null;
    sortField?: "name" | "size" | "mtime" | "kind";
    sortDir?: "asc" | "desc";
    onSortColumn?: (field: "name" | "size" | "mtime" | "kind") => void;
    onToggleSelect: (name: string) => void;
    onActivate: (entry: FsEntryMeta, event?: MouseEvent) => void;
    onPreview: (entry: FsEntryMeta) => void;
    onToggleMenu: (name: string) => void;
    onCloseMenu: () => void;
    onStartRename: (name: string) => void;
    onSubmitRename: (name: string) => void;
    onCancelRename: () => void;
    onCopyPath: (name: string) => void;
    onZipEntry: (name: string) => void;
    onStartDelete: (name: string) => void;
    onConfirmDelete: (name: string) => void;
    onCancelDelete: () => void;
  } = $props();

  // Row height fallback for the list before the first row is measured.
  const ROW_H_FALLBACK = 38;

  let folder = $derived(thumbnailFolder(dirPath));
  let listEl = $state<HTMLUListElement | undefined>(undefined);
  let rowH = $state(ROW_H_FALLBACK);
  let metrics = $state<ScrollMetrics>({ scrollTop: 0, viewportH: 0 });
  let isFinder = $derived(variant === "finder");
  let hasAnySelected = $derived(selectedNames.size > 0);

  let windowed = $derived(entries.length > LIST_WINDOW_THRESHOLD);
  let range = $derived(windowed
    ? visibleRange({ scrollTop: metrics.scrollTop, viewportH: metrics.viewportH, rowH, count: entries.length })
    : { start: 0, end: entries.length, offsetTop: 0, totalHeight: 0 });
  let mounted = $derived(range.start === 0 && range.end === entries.length
    ? entries
    : entries.slice(range.start, range.end));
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
    void entries;
    if (!windowed || !listEl) return;
    return watchScroll(listEl, () => untrack(sync));
  });

  function handleContextMenu(event: MouseEvent, entry: FsEntryMeta) {
    event.preventDefault();
    onToggleMenu(entry.name);
  }

  const finderColumns = [
    ["name", "Name", "is-name"], ["mtime", "Date Modified", "is-date"],
    ["size", "Size", "is-size"], ["kind", "Kind", "is-kind"],
  ] as const;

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
  {:else if isFinder}
    <div class="finder-list-head" role="group" aria-label="Sort files">
      {#each finderColumns as [field, label, column]}
        {@const active = sortField === field}
        <button type="button" class="finder-col-btn {column}" class:is-sorted={active}
          aria-label={active ? `${label}, sorted ${sortDir === "asc" ? "ascending" : "descending"}` : label}
          onclick={() => onSortColumn?.(field)}>
          {label}{#if active}<span class="sort-direction" class:descending={sortDir === "desc"} aria-hidden="true">{sortArrow(field)}</span>{/if}
        </button>
      {/each}
    </div>
  {/if}
  <ul
    class="entry-list"
    data-view-mode="list"
    data-windowed={windowed ? "true" : "false"}
    bind:this={listEl}
    style:padding-top={`${padTop}px`}
    style:padding-bottom={`${padBottom}px`}
  >
    {#each mounted as entry, index (entry.name)}
      {@const visual = entryVisualFor(entry)}
      {@const isRowSelected = selectedNames.has(entry.name) || (selectedNames.size === 0 && (selectedName === entry.name || previewName === entry.name))}
      <li
        class="entry-item"
        class:finder-stripe={isFinder && (range.start + index) % 2 === 0}
        class:selected={isRowSelected}
        class:menu-open={openMenuName === entry.name || confirmDeleteName === entry.name}
        draggable={!busy && renamingName !== entry.name}
        data-entry-row={entry.name}
        data-entry-dir={dirPath}
        data-entry-kind={entry.kind}
        data-drop-dir={entry.kind === "dir" ? joinFsPath(dirPath, entry.name) : undefined}
        oncontextmenu={(e) => handleContextMenu(e, entry)}
      >
        <label class="file-selection">
          <input
            type="checkbox"
            class="entry-check"
            aria-label={`Select ${entry.name}`}
            checked={selectedNames.has(entry.name)}
            disabled={busy}
            onchange={() => onToggleSelect(entry.name)}
          />
        </label>
        {#if renamingName === entry.name}
          <form class="rename-inline-row" onsubmit={(e) => { e.preventDefault(); onSubmitRename(entry.name); }}>
            <label class="sr-only" for={`${uid}-rn-${entry.name}`}>Rename {entry.name}</label>
            <input id={`${uid}-rn-${entry.name}`} type="text" bind:value={renameDraft} disabled={busy} autocomplete="off" use:focusEntryAction={onCancelRename} />
            <button type="submit" class="compact-btn primary" disabled={busy}>Save</button>
            <button type="button" class="compact-btn" disabled={busy} onclick={onCancelRename}>Cancel</button>
          </form>
        {:else}
          <button type="button" class="entry-row" class:is-dir={entry.kind === "dir"} class:selected={isRowSelected} disabled={busy} title={entry.name} data-entry-open={entry.name} onclick={(e) => onActivate(entry, e)}>
            <span class="entry-name" data-drag-handle>
              {#if visual.kind === "folder"}
                <svg class="folder-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
              {:else if isFinder && visual.kind === "image"}
                <span class="list-thumbnail" aria-hidden="true">
                  <FileThumbnail {folder} name={entry.name}>
                    <span class="list-media-dot" style:background={visual.gradient}></span>
                  </FileThumbnail>
                </span>
              {:else if visual.kind === "image" || visual.kind === "audio" || visual.kind === "video"}
                <span class="list-media-dot" style:background={visual.gradient} aria-hidden="true"></span>
              {:else}
                <span class="doc-card" aria-hidden="true">
                  <span class="doc-card-ext" style:--badge-color={visual.color}>{visual.badge || entryBadgeText(entry)}</span>
                </span>
              {/if}
              <span class="entry-label">{entry.name}</span>
            </span>
            {#if isFinder}
              <span class="finder-cell-date">{entry.mtime ? formatMtime(entry.mtime) : "-"}</span>
              <span class="finder-cell-size">{entry.kind === "file" ? bytes(entry.size) : "-"}</span>
              <span class="finder-cell-kind">{entryKindLabel(entry)}</span>
            {:else if variant !== "explorer"}
              <span class="entry-trailing">
                {#if entry.mtime}<span class="mtime-badge">{formatMtime(entry.mtime)}</span>{/if}
                {#if entry.kind === "file"}<span class="size-badge">{bytes(entry.size)}</span>{/if}
                <span class="kind-col-badge">{entryKindLabel(entry)}</span>
                {#if variant === "ios-files" && entry.kind === "dir"}<span class="ios-chev" aria-hidden="true">&#8250;</span>{/if}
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
      </li>
    {/each}
  </ul>
</div>
