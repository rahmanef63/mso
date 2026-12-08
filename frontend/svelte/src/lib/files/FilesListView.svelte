<script lang="ts">
  import { untrack } from "svelte";
  import { bytes } from "../format.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { entryBadgeText, entryKindLabel, formatMtime } from "./files-meta.ts";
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

  // Row height fallback for the list before the first row is measured: the
  // `.entry-row` control height (2.5rem) plus the row gap and padding.
  const ROW_H_FALLBACK = 48;

  let listEl = $state<HTMLUListElement | undefined>(undefined);
  let rowH = $state(ROW_H_FALLBACK);
  let metrics = $state<ScrollMetrics>({ scrollTop: 0, viewportH: 0 });

  let windowed = $derived(entries.length > LIST_WINDOW_THRESHOLD);
  let range = $derived(windowed
    ? visibleRange({ scrollTop: metrics.scrollTop, viewportH: metrics.viewportH, rowH, count: entries.length })
    : { start: 0, end: entries.length, offsetTop: 0, totalHeight: 0 });
  // An inline rename or delete confirmation is not pinned into the window. The
  // draft text lives in FilesManager state (`renameDraft`), so scrolling the row
  // out only drops its chrome; scrolling back re-renders the form with the same
  // draft. Pinning instead would mount every row between the window and the edit,
  // which is the cost this change exists to remove.
  let mounted = $derived(range.start === 0 && range.end === entries.length
    ? entries
    : entries.slice(range.start, range.end));
  // Top/bottom padding reserve the rows that are not mounted, so the scrollbar
  // and the scroll position stay honest for the whole directory.
  let padTop = $derived(windowed ? range.start * rowH : 0);
  let padBottom = $derived(windowed ? Math.max(0, range.totalHeight - range.end * rowH) : 0);

  // One measurement per frame keeps the row pitch honest. The pitch is the
  // average gap between the first and last mounted row, not the first row alone:
  // a single row's box varies by a fraction of a pixel (badge/font rounding), and
  // sampling one row makes the correction oscillate against its own resize.
  // ponytail: uniform row height assumption. A row that wraps (very narrow
  // window) drifts the window by that delta; if that ever matters, measure each
  // row and window on cumulative offsets instead of `count * rowH`.
  function sync() {
    const el = listEl;
    if (!el) return;
    const rows = el.querySelectorAll(".entry-item");
    // A user parked at the end must stay at the end when the corrected pitch
    // grows the list under them.
    const pinnedToBottom = isScrolledToBottom(el);
    if (rows.length >= 2) {
      const first = rows[0].getBoundingClientRect().top;
      const last = rows[rows.length - 1].getBoundingClientRect().top;
      const measured = (last - first) / (rows.length - 1);
      if (measured > 0 && Math.abs(measured - rowH) > 0.5) {
        // Rebase before assigning so the rebase reads the old pitch.
        rebaseToPitch(el, rowH, measured);
        rowH = measured;
      }
    }
    metrics = scrollMetrics(el);
    if (pinnedToBottom) scrollToBottom(el);
  }

  $effect(() => {
    // Re-attach when the entry set changes: a directory switch keeps the same
    // <ul>, so cached scroll metrics would otherwise describe the old list.
    void entries;
    if (!windowed || !listEl) return;
    return watchScroll(listEl, () => untrack(sync));
  });
</script>

<ul
  class="entry-list"
  data-view-mode="list"
  data-windowed={windowed ? "true" : "false"}
  bind:this={listEl}
  style:padding-top={`${padTop}px`}
  style:padding-bottom={`${padBottom}px`}
>
  {#each mounted as entry (entry.name)}
    {@const visual = entryVisualFor(entry)}
    <li class="entry-item" class:selected={selectedNames.has(entry.name) || selectedName === entry.name || previewName === entry.name} class:menu-open={openMenuName === entry.name || confirmDeleteName === entry.name}>
      <input type="checkbox" class="entry-check" aria-label={`Select ${entry.name}`} checked={selectedNames.has(entry.name)} disabled={busy} onchange={() => onToggleSelect(entry.name)} />
      {#if renamingName === entry.name}
        <form class="rename-inline-row" onsubmit={(e) => { e.preventDefault(); onSubmitRename(entry.name); }}>
          <label class="sr-only" for={`${uid}-rn-${entry.name}`}>Rename {entry.name}</label>
          <input id={`${uid}-rn-${entry.name}`} type="text" bind:value={renameDraft} disabled={busy} autocomplete="off" onkeydown={(e) => { if (e.key === "Escape") onCancelRename(); }} />
          <button type="submit" class="compact-btn primary" disabled={busy}>Save</button>
          <button type="button" class="compact-btn" disabled={busy} onclick={onCancelRename}>Cancel</button>
        </form>
      {:else}
        <button type="button" class="entry-row" class:is-dir={entry.kind === "dir"} class:selected={selectedNames.has(entry.name) || selectedName === entry.name || previewName === entry.name} disabled={busy} data-entry-open={entry.name} onclick={(e) => onActivate(entry, e)}>
          <span class="entry-name">
            {#if visual.kind === "folder"}
              <svg class="folder-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
            {:else if visual.kind === "image" || visual.kind === "audio" || visual.kind === "video"}
              <span class="list-media-dot" style:background={visual.gradient} aria-hidden="true"></span>
            {:else}
              <span class="doc-card" aria-hidden="true">
                <span class="doc-card-ext" style:background={visual.color}>{visual.badge || entryBadgeText(entry)}</span>
              </span>
            {/if}
            <span class="entry-label">{entry.name}</span>
          </span>
          <span class="entry-trailing">
            {#if entry.mtime}<span class="mtime-badge">{formatMtime(entry.mtime)}</span>{/if}
            {#if entry.kind === "file"}<span class="size-badge">{bytes(entry.size)}</span>{/if}
            <span class="kind-col-badge">{entryKindLabel(entry)}</span>
            {#if variant === "ios-files" && entry.kind === "dir"}<span class="ios-chev" aria-hidden="true">&#8250;</span>{/if}
          </span>
        </button>
      {/if}
      <div class="entry-actions">
        {#if confirmDeleteName === entry.name}
          <button type="button" class="compact-btn danger" disabled={busy} onclick={() => onConfirmDelete(entry.name)}>Confirm delete</button>
          <button type="button" class="compact-btn" disabled={busy} onclick={onCancelDelete}>Cancel</button>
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
          <button type="button" class="entry-delete" disabled={busy} data-delete-entry={entry.name} aria-label={`Delete ${entry.name}`} onclick={() => onStartDelete(entry.name)}>Delete</button>
        {/if}
      </div>
    </li>
  {/each}
</ul>
