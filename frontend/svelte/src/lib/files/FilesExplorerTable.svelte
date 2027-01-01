<script lang="ts">
  import FilesFolderGlyph from "./FilesFolderGlyph.svelte";
  import { joinFsPath } from "./files-path-utils.ts";
  import { bytes } from "../format.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import {
    entryBadgeText, entryKindLabel, formatMtime, type SortDir, type SortField,
  } from "./files-meta.ts";
  import { focusEntryAction } from "./files-entry-focus.ts";
  import FilesEntryMenu from "./FilesEntryMenu.svelte";

  let {
    entries, touch, selecting,
    dirPath,
    busy,
    selectedName,
    selectedNames,
    previewName,
    openMenuName,
    renamingName,
    renameDraft = $bindable(""),
    confirmDeleteName,
    sortField,
    sortDir,
    onSortColumn,
    onToggleSelect,
    onToggleSelectAll,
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
    touch: boolean; selecting: boolean;
    entries: readonly FsEntryMeta[];
    dirPath: string;
    busy: boolean;
    selectedName: string | null;
    selectedNames: ReadonlySet<string>;
    previewName: string | null;
    openMenuName: string | null;
    renamingName: string | null;
    renameDraft: string;
    confirmDeleteName: string | null;
    sortField: SortField;
    sortDir: SortDir;
    onSortColumn: (field: SortField) => void;
    onToggleSelect: (name: string) => void;
    onToggleSelectAll: () => void;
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

  let allSelected = $derived(entries.length > 0 && entries.every((e) => selectedNames.has(e.name)));
  const sortMark = (field: SortField) => (sortField === field ? (sortDir === "asc" ? " ^" : " v") : "");
</script>

<div class="explorer-table" data-view-mode="details">
  <div class="exp-head">
    {#if !touch || selecting}<label class="file-selection">
      <input
        type="checkbox"
        class="entry-check"
        aria-label="Select all entries"
        checked={allSelected}
        disabled={busy || entries.length === 0}
        onchange={onToggleSelectAll}
      />
    </label>{:else}<span></span>{/if}
    <button type="button" class="exp-sort-btn" onclick={() => onSortColumn("name")}>Name{sortMark("name")}</button>
    <button type="button" class="exp-sort-btn exp-col-mtime" onclick={() => onSortColumn("mtime")}>Modified{sortMark("mtime")}</button>
    <button type="button" class="exp-sort-btn exp-col-type" onclick={() => onSortColumn("kind")}>Type{sortMark("kind")}</button>
    <button type="button" class="exp-sort-btn exp-col-size" onclick={() => onSortColumn("size")}>Size{sortMark("size")}</button>
    <span class="exp-actions-head sr-only">Actions</span>
  </div>
  {#each entries as entry (entry.name)}
    {@const checked = selectedNames.has(entry.name)}
    <!-- svelte-ignore a11y_no_static_element_interactions: the row only adds pointer shortcuts for its own buttons -->
    <div
      class="exp-row" class:selected={checked || (selectedNames.size === 0 && (selectedName === entry.name || previewName === entry.name))}
      draggable={!busy && renamingName !== entry.name} data-entry-row={entry.name} data-entry-dir={dirPath} data-entry-kind={entry.kind}
      data-drop-dir={entry.kind === "dir" ? joinFsPath(dirPath, entry.name) : undefined}
      oncontextmenu={(e) => { e.preventDefault(); onToggleMenu(entry.name); }}
    >
      {#if !touch || selecting}<label class="file-selection">
        <input
          type="checkbox"
          class="entry-check"
          aria-label={`Select ${entry.name}`}
          checked={checked}
          disabled={busy}
          onchange={() => onToggleSelect(entry.name)}
        />
      </label>{:else}<span></span>{/if}
      {#if renamingName === entry.name}
        <form
          class="rename-inline-row"
          onsubmit={(e) => { e.preventDefault(); onSubmitRename(entry.name); }}
        >
          <label class="sr-only" for={`rename-exp-${entry.name}`}>Rename {entry.name}</label>
          <input
            id={`rename-exp-${entry.name}`}
            type="text"
            bind:value={renameDraft}
            disabled={busy}
            autocomplete="off"
            use:focusEntryAction={onCancelRename}
          />
          <button type="submit" class="compact-btn primary" disabled={busy}>Save</button>
          <button type="button" class="compact-btn" disabled={busy} onclick={onCancelRename}>Cancel</button>
        </form>
      {:else}
        <button
          type="button"
          class="exp-open"
          disabled={busy}
          title={entry.name} data-entry-open={entry.name}
          aria-pressed={checked} onclick={(e) => selecting ? onToggleSelect(entry.name) : onActivate(entry, e)}
        >
          {#if touch && entry.kind === "dir"}
            <span data-drag-handle><FilesFolderGlyph /></span>
          {:else}
            <span class="exp-glyph" data-drag-handle class:dir={entry.kind === "dir"} aria-hidden="true">{entryBadgeText(entry)}</span>
          {/if}
          <span class="exp-name" data-drag-handle>{entry.name}</span>
        </button>
      {/if}
      <span class="exp-mtime">{formatMtime(entry.mtime)}</span>
      <span class="exp-type">{entryKindLabel(entry)}</span>
      <span class="exp-size">{entry.kind === "file" ? bytes(entry.size) : ""}</span>
      <div class="entry-actions">
        {#if confirmDeleteName === entry.name}
          <button type="button" class="compact-btn danger" disabled={busy} onclick={() => onConfirmDelete(entry.name)}>
            Confirm delete
          </button>
          <button type="button" class="compact-btn" disabled={busy} use:focusEntryAction={onCancelDelete} onclick={onCancelDelete}>Cancel</button>
        {:else}
          <FilesEntryMenu
            {entry}
            {dirPath}
            {busy}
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
    </div>
  {/each}
</div>
