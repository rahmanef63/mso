<script lang="ts">
  import "./files-icon-view.css";
  import { untrack } from "svelte";
  import type { FsEntryMeta } from "./files-api.ts";
  import FileThumbnail, { thumbnailFolder } from "./FileThumbnail.svelte";
  import { entryBadgeText } from "./files-meta.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import { focusEntryAction } from "./files-entry-focus.ts";
  import FilesEntryMenu from "./FilesEntryMenu.svelte";
  import {
    isScrolledToBottom,
    rebaseToPitch,
    scrollMetrics,
    scrollToBottom,
    watchScroll,
    type ScrollMetrics,
  } from "./files-window.ts";
  import {
    GRID_WINDOW_THRESHOLD,
    measureGridColumns,
    measureGridRowPitch,
    visibleGridRange,
  } from "./files-grid-window.ts";

  let {
    entries, uid, variant, selecting,
    dirPath,
    busy,
    selectedNames,
    previewName,
    openMenuName,
    renamingName,
    renameDraft = $bindable(""),
    confirmDeleteName,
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
    uid: string; variant: string; selecting: boolean;
    entries: readonly FsEntryMeta[];
    dirPath: string;
    busy: boolean;
    selectedNames: ReadonlySet<string>;
    previewName: string | null;
    openMenuName: string | null;
    renamingName: string | null;
    renameDraft: string;
    confirmDeleteName: string | null;
    onToggleSelect: (name: string) => void;
    onActivate: (entry: FsEntryMeta, event?: MouseEvent) => void;
    onPreview: (entry: FsEntryMeta) => void;
    onToggleMenu: (name: string) => void;
    onCloseMenu: () => void;
    onStartRename: (name: string) => void;
    onSubmitRename: (fromName: string) => void;
    onCancelRename: () => void;
    onCopyPath: (name: string) => void;
    onZipEntry: (name: string) => void;
    onStartDelete: (name: string) => void;
    onConfirmDelete: (name: string) => void;
    onCancelDelete: () => void;
  } = $props();

  const ROW_H_FALLBACK = 148;
  const COLS_FALLBACK = 4;

  let folder = $derived(thumbnailFolder(dirPath));
  let gridEl = $state<HTMLUListElement | undefined>(undefined);
  let rowH = $state(ROW_H_FALLBACK);
  let columns = $state(COLS_FALLBACK);
  let metrics = $state<ScrollMetrics>({ scrollTop: 0, viewportH: 0 });
  let windowed = $derived(entries.length > GRID_WINDOW_THRESHOLD);
  let range = $derived(
    windowed
      ? visibleGridRange({
          scrollTop: metrics.scrollTop,
          viewportH: metrics.viewportH,
          rowH,
          columns,
          count: entries.length,
        })
      : { start: 0, end: entries.length, startRow: 0, endRow: 0, totalRows: 0, padTop: 0, padBottom: 0, totalHeight: 0 },
  );
  let mounted = $derived(
    range.start === 0 && range.end === entries.length
      ? entries
      : entries.slice(range.start, range.end),
  );
  let padTop = $derived(windowed ? range.padTop : 0);
  let padBottom = $derived(windowed ? range.padBottom : 0);

  function sync() {
    const el = gridEl;
    if (!el) return;
    const pinnedToBottom = isScrolledToBottom(el);
    const nextCols = measureGridColumns(el, columns);
    if (nextCols !== columns) columns = nextCols;
    const measured = measureGridRowPitch(el, nextCols, rowH);
    if (measured > 0 && Math.abs(measured - rowH) > 0.5) {
      rebaseToPitch(el, rowH, measured);
      rowH = measured;
    }
    metrics = scrollMetrics(el);
    if (pinnedToBottom) scrollToBottom(el);
  }

  $effect(() => {
    void entries;
    if (!windowed || !gridEl) return;
    return watchScroll(gridEl, () => untrack(sync));
  });
</script>

<ul
  class="icon-grid"
  data-view-mode="grid"
  data-windowed={windowed ? "true" : "false"}
  bind:this={gridEl}
  style:padding-top={`${padTop}px`}
  style:padding-bottom={`${padBottom}px`}
>
  {#each mounted as entry (entry.name)}
    {@const checked = selectedNames.has(entry.name)}
    {@const visual = entryVisualFor(entry)}
    <li
      class="icon-cell" class:selected={checked || (selectedNames.size === 0 && previewName === entry.name)} class:menu-open={openMenuName === entry.name}
      draggable={!busy && renamingName !== entry.name} data-entry-row={entry.name} data-entry-dir={dirPath} data-entry-kind={entry.kind}
      data-drop-dir={entry.kind === "dir" ? joinFsPath(dirPath, entry.name) : undefined}
      oncontextmenu={(e) => { e.preventDefault(); onToggleMenu(entry.name); }}
    >
      <div class="icon-cell-top">
        {#if selecting || (variant !== "finder" && variant !== "ios-files")}
        <label class="file-selection">
          <input
            type="checkbox"
            class="entry-check"
            aria-label={`Select ${entry.name}`}
            checked={checked}
            disabled={busy}
            onchange={() => onToggleSelect(entry.name)}
          />
        </label>
        {/if}
        <FilesEntryMenu
          {entry}
          {dirPath}
          {busy}
          selection={variant === "finder" ? { checked, toggle: () => onToggleSelect(entry.name) } : undefined}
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
      </div>

      {#if renamingName === entry.name}
        <form
          class="rename-inline-form"
          onsubmit={(e) => { e.preventDefault(); onSubmitRename(entry.name); }}
        >
          <label class="sr-only" for={`${uid}-rename-grid-${entry.name}`}>Rename {entry.name}</label>
          <input
            id={`${uid}-rename-grid-${entry.name}`}
            type="text"
            bind:value={renameDraft}
            disabled={busy}
            autocomplete="off"
            use:focusEntryAction={onCancelRename}
          />
          <div class="rename-inline-actions">
            <button type="submit" class="compact-btn primary" disabled={busy}>Save</button>
            <button type="button" class="compact-btn" disabled={busy} onclick={onCancelRename}>Cancel</button>
          </div>
        </form>
      {:else}
        <button
          type="button"
          class="icon-open"
          class:is-dir={entry.kind === "dir"}
          disabled={busy}
          title={entry.name} data-entry-open={entry.name}
          aria-pressed={checked} onclick={(e) => selecting ? onToggleSelect(entry.name) : onActivate(entry, e)}
        >
          <span class="icon-stage" data-visual={visual.kind} aria-hidden="true" data-drag-handle>
            {#if visual.kind === "folder"}
              {#if variant === "finder" || variant === "ios-files"}
                <span class="grid-folder"></span>
              {:else}
                <svg class="apple-folder-icon" viewBox="0 0 24 24"><use href="#g-folder-fill" /></svg>
              {/if}
            {:else if visual.kind === "image"}
              <FileThumbnail {folder} name={entry.name} allowOriginal>
                <span class="apple-media-tile" style:background={visual.gradient}>
                  <svg viewBox="0 0 24 24"><use href="#g-photo" /></svg>
                </span>
              </FileThumbnail>
            {:else if visual.kind === "audio"}
              <span class="apple-media-tile is-audio" style:background={visual.gradient}>
                <svg viewBox="0 0 24 24"><path d="M11 5L6 9H3v6h3l5 4V5zM15.5 8.5a5 5 0 010 7M18.5 6a8.5 8.5 0 010 12" /></svg>
              </span>
            {:else if visual.kind === "video"}
              <span class="apple-media-tile is-video" style:background={visual.gradient}>
                <svg viewBox="0 0 24 24"><path d="M8 5.5v13l11-6.5-11-6.5z" fill="currentColor" stroke="none" /></svg>
              </span>
            {:else}
              <span class="apple-doc-sheet">
                <span class="apple-doc-fold"></span>
                <span class="apple-doc-pill" style:background={visual.color}>{visual.badge || entryBadgeText(entry)}</span>
              </span>
            {/if}
          </span>
          <span class="icon-label" data-drag-handle title={entry.name}>{entry.name}</span>
        </button>
      {/if}

      {#if confirmDeleteName === entry.name}
        <div class="icon-cell-actions">
          <button type="button" class="compact-btn danger" disabled={busy} onclick={() => onConfirmDelete(entry.name)}>
            Confirm delete
          </button>
          <button type="button" class="compact-btn" disabled={busy} use:focusEntryAction={onCancelDelete} onclick={onCancelDelete}>Cancel</button>
        </div>
      {/if}
    </li>
  {/each}
</ul>
