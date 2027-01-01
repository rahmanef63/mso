<script lang="ts">
  import "./files-structured-views.css";
  import type { FsEntryMeta } from "./files-api.ts";
  import { groupByRecency } from "./files-date-groups.ts";
  import { joinFsPath } from "./files-path-utils.ts";
  import FilesExplorerTable from "./FilesExplorerTable.svelte";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import type { FilesViewMode } from "./files-view-modes.ts";
  import FilesGalleryView from "./FilesGalleryView.svelte";
  import FilesGridView from "./FilesGridView.svelte";
  import FilesListView from "./FilesListView.svelte";
  import FilesTouchListTools from "./FilesTouchListTools.svelte";
  import FilesTreeView from "./FilesTreeView.svelte";
  import type { SortDir, SortField } from "./files-meta.ts";

  let {
    mode,
    listing,
    variant = "finder",
    uid = "files",
    entries,
    dirPath,
    busy,
    showHidden = true,
    selectedName,
    selectedNames,
    previewName,
    previewPath,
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
    onSelectNames,
    tapOpens = false,
    onNavigatePath,
    onPreviewPath,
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
    mode: FilesViewMode;
    listing: readonly FsEntryMeta[];
    variant?: FilesPresentation;
    uid?: string;
    showHidden?: boolean;
    selectedName: string | null;
    entries: readonly FsEntryMeta[];
    dirPath: string;
    busy: boolean;
    selectedNames: ReadonlySet<string>;
    previewName: string | null;
    previewPath?: string | null;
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
    onSelectNames: (names: string[]) => void;
    tapOpens?: boolean;
    onNavigatePath?: (path: string) => void;
    onPreviewPath?: (path: string, entry?: FsEntryMeta) => void;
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

  let selectingPath = $state<string | null>(null);
  const touchTools = $derived(variant === "ios-files" && (mode === "grid" || mode === "columns"));
  const selecting = $derived(touchTools && (selectingPath === dirPath || selectedNames.size > 0));
  function toggleSelection() {
    if (selecting) { selectingPath = null; onSelectNames([]); }
    else selectingPath = dirPath;
  }
  const copy = (name: string) => onCopyPath(joinFsPath(dirPath, name));
  let iconGroups = $derived(variant === "explorer" ? groupByRecency(entries) : [{ id: "all", label: "", entries: [...entries] }]);
</script>

{#if touchTools}
  <FilesTouchListTools count={entries.length} {busy} {selecting} {sortField} {sortDir}
    onSortColumn={mode === "grid" ? onSortColumn : undefined} {onSelectNames} onToggle={toggleSelection} selectedCount={entries.filter(e => selectedNames.has(e.name)).length}
    onSelectAll={() => onSelectNames(entries.map(e => e.name))} />
{/if}
{#if mode === "gallery"}
  <FilesGalleryView {entries} {dirPath} {busy} {selectedName} {selectedNames} {previewName}
    {onSelectNames} {onActivate} {onPreview} />
{:else if mode === "grid"}
  {#each iconGroups as group (group.id)}
    <section class="icon-group" aria-label={group.label || "Files"}>
      {#if group.label}<h3 class="icon-group-title">{group.label}</h3>{/if}
      <FilesGridView
        {uid} {variant} {selecting} entries={group.entries} {dirPath} {busy} {selectedNames} {previewName} {openMenuName} {renamingName}
        bind:renameDraft {confirmDeleteName}
        onToggleSelect={onToggleSelect} onActivate={onActivate} onPreview={onPreview}
        onToggleMenu={onToggleMenu} onCloseMenu={onCloseMenu} onStartRename={onStartRename}
        onSubmitRename={onSubmitRename} onCancelRename={onCancelRename} onCopyPath={copy}
        onZipEntry={onZipEntry} onStartDelete={onStartDelete}
        onConfirmDelete={onConfirmDelete} onCancelDelete={onCancelDelete}
      />
    </section>
  {/each}
{:else if mode === "tree" || mode === "browser"}
  <!-- Replace cached children when the controller supplies a fresh folder listing.
       Sorting, filtering and switching between both views keep the current snapshot. -->
  {#key listing}
    <FilesTreeView {variant} columns={mode === "browser"}
      {entries} {dirPath} {busy} {showHidden}
      {selectedName} {selectedNames} {previewName} {sortField} {sortDir}
      onSortColumn={onSortColumn}
      onActivate={onActivate}
      onNavigatePath={(p) => onNavigatePath?.(p)}
      onPreviewPath={(p, entry) => onPreviewPath?.(p, entry)}
      {onSelectNames} {tapOpens}
    />
  {/key}
{:else if mode === "list" || (mode === "columns" && variant === "finder")}
  <FilesListView
    details={mode === "columns"} {listing} {showHidden} {onNavigatePath} {onPreviewPath}
    {onSelectNames} {entries} {dirPath} {busy} {variant} {uid}
    {selectedName} {selectedNames} {previewName} {previewPath} {openMenuName} {renamingName}
    bind:renameDraft {confirmDeleteName} {sortField} {sortDir}
    onSortColumn={onSortColumn}
    onToggleSelect={onToggleSelect} onActivate={onActivate} onPreview={onPreview}
    onToggleMenu={onToggleMenu} onCloseMenu={onCloseMenu} onStartRename={onStartRename}
    onSubmitRename={onSubmitRename} onCancelRename={onCancelRename} onCopyPath={copy}
    onZipEntry={onZipEntry} onStartDelete={onStartDelete}
    onConfirmDelete={onConfirmDelete} onCancelDelete={onCancelDelete}
  />
{:else}
  <FilesExplorerTable touch={touchTools} {selecting}
    {entries} {dirPath} {busy} {selectedName} {selectedNames} {previewName} {openMenuName}
    {renamingName} bind:renameDraft {confirmDeleteName} {sortField} {sortDir}
    onSortColumn={onSortColumn} onToggleSelect={onToggleSelect} onToggleSelectAll={onToggleSelectAll}
    onActivate={onActivate} onPreview={onPreview} onToggleMenu={onToggleMenu}
    onCloseMenu={onCloseMenu} onStartRename={onStartRename} onSubmitRename={onSubmitRename}
    onCancelRename={onCancelRename} onCopyPath={copy} onZipEntry={onZipEntry}
    onStartDelete={onStartDelete} onConfirmDelete={onConfirmDelete} onCancelDelete={onCancelDelete}
  />
{/if}
