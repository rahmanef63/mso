<script lang="ts">
  import FinderRailToggle from "./FinderRailToggle.svelte";
  import FilesLocation from "./FilesLocation.svelte";
  import { touchGlyphs } from "./files-touch-glyphs.ts";
  import FilesTouchMenu from "./FilesTouchMenu.svelte";
  import FilesMenu from "./FilesMenu.svelte";
  import FilesTypeFilter from "./FilesTypeFilter.svelte";
  import type { FileTypeFilter } from "./files-entry-meta.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import { viewModeLabel } from "./files-select-actions.ts";

  export type FilesViewMode = "list" | "grid" | "columns" | "tree";
  export type PathCrumb = { label: string; path: string };
  const SORT_FIELDS = { name: "Name", mtime: "Date modified", kind: "Kind", size: "Size" };
  const VIEW_MODES: readonly FilesViewMode[] = ["grid", "list", "columns", "tree"];

  let {
    onCopyPath, variant, path, folderTitle, pathSegments, canGoParent,
    canGoBack = false, canGoForward = false, loading, busy, viewMode,
    previewOpen = false, splitOpen = false, opsOpen = false, storageOpen = false,
    bookmarked = false, shelfCount = 0, canUndo = false, canRedo = false,
    fileType = $bindable<FileTypeFilter>("all"), filterText = $bindable(""), sidebarOpen = $bindable(false), creatingFolder,
    sortField = "name", sortDir = "asc", showHidden = true,
    onSortField, onToggleSortDir, onToggleHidden,
    onGoParent, onGoBack, onGoForward, onNavigate, onViewMode, onTogglePreview,
    onTriggerUpload, onToggleNewFolder, onRefresh, onToggleBookmark,
    onNewTab, onToggleSplit, onToggleOps, onToggleShelf, onToggleStorage,
    onOpenQuickJump, onOpenCommandPalette, onUndo, onRedo,
  }: {
    onCopyPath: (path: string) => void; variant: FilesPresentation; path: string; folderTitle: string;
    pathSegments: readonly PathCrumb[]; canGoParent: boolean; canGoBack?: boolean;
    canGoForward?: boolean; loading: boolean; busy: boolean; viewMode: FilesViewMode;
    previewOpen?: boolean; splitOpen?: boolean; opsOpen?: boolean; storageOpen?: boolean; bookmarked?: boolean; shelfCount?: number;
    canUndo?: boolean; canRedo?: boolean; fileType?: FileTypeFilter; filterText: string; sidebarOpen: boolean;
    sortField?: "name" | "size" | "mtime" | "kind"; sortDir?: "asc" | "desc"; showHidden?: boolean;
    onSortField?: (field: "name" | "size" | "mtime" | "kind") => void;
    onToggleSortDir?: () => void; onToggleHidden?: () => void;
    creatingFolder: boolean; onGoParent: () => void; onGoBack?: () => void;
    onGoForward?: () => void; onNavigate: (p: string) => void;
    onViewMode: (m: FilesViewMode) => void; onTogglePreview?: () => void;
    onTriggerUpload?: () => void; onToggleNewFolder: () => void; onRefresh: () => void;
    onToggleBookmark?: () => void; onNewTab?: () => void; onToggleSplit?: () => void; onToggleOps?: () => void;
    onToggleShelf?: () => void; onToggleStorage?: () => void; onOpenQuickJump?: () => void; onOpenCommandPalette?: () => void;
    onUndo?: () => void; onRedo?: () => void;
  } = $props();

  let explorer = $derived(variant === "explorer"), finder = $derived(variant === "finder");
  let ios = $derived(variant === "ios-files"), mobile = $derived(ios || variant === "android-files");
  let filter: HTMLInputElement, location: FilesLocation;

  export function focusAddressBar() { void location?.focusAddressBar(); }
  export function focusFilterInput() { filter?.focus(); filter?.select(); }
</script>

{#snippet newFolder(icon = false)}
  <button type="button" class:file-command={icon} title="New folder" aria-label="New folder"
    aria-haspopup="dialog" aria-expanded={creatingFolder} disabled={loading || busy} onclick={onToggleNewFolder}>
    {#if icon || ios}
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 5h7l2 2h9v12H3zM12 10v6m-3-3h6"/></svg>
    {/if}{#if !icon}New folder{/if}
  </button>
{/snippet}
{#snippet glyph(name: keyof typeof touchGlyphs)}
  {#if ios}<svg viewBox="0 0 24 24" aria-hidden="true"><path d={touchGlyphs[name]}/></svg>{/if}
{/snippet}
{#snippet upload()}
  <button type="button" disabled={loading || busy} onclick={onTriggerUpload}>{@render glyph("upload")}Upload files</button>
{/snippet}
{#snippet sorting()}
  <fieldset>
    <legend>Sort by</legend>
    {#each Object.entries(SORT_FIELDS) as [key, label]}
      <button type="button" aria-pressed={sortField === key} onclick={() => onSortField?.(key as typeof sortField)}>{label}</button>
    {/each}
  </fieldset>
  <hr />
  <button type="button" onclick={onToggleSortDir}>{@render glyph("direction")}Sort {sortDir === "asc" ? "descending" : "ascending"}</button>
{/snippet}
{#snippet views()}
  {#each VIEW_MODES as mode}
    <button type="button" aria-pressed={viewMode === mode} onclick={() => onViewMode(mode)}>{viewModeLabel(mode)}</button>
  {/each}
{/snippet}
{#snippet mobileCommands()}
  {#if ios}{@render newFolder()}{/if}
  <button type="button" onclick={() => onCopyPath(path)}>{@render glyph("copy")}Copy path</button>
  <button type="button" disabled={loading || busy} onclick={onRefresh}>{@render glyph("refresh")}Refresh</button>
{/snippet}
{#snippet tools()}
  <button type="button" disabled={loading} aria-pressed={previewOpen} onclick={onTogglePreview}>{@render glyph("preview")}Preview</button>
  <button type="button" aria-pressed={splitOpen} onclick={onToggleSplit}>{@render glyph("split")}Split view</button>
  <button type="button" aria-pressed={opsOpen} onclick={onToggleOps}>{@render glyph("transfer")}Search and transfer</button>
  <button type="button" aria-pressed={storageOpen} onclick={onToggleStorage}>{@render glyph("storage")}Storage usage</button>
  <button type="button" onclick={onToggleShelf}>{@render glyph("shelf")}Drop zone{shelfCount ? ` (${shelfCount})` : ""}</button>
  <button type="button" onclick={onOpenCommandPalette}>{@render glyph("commands")}File commands</button>
{/snippet}
{#snippet more()}
  <FilesMenu label={mobile ? "Actions" : "More commands"} iconOnly>
    {#if ios}<FilesTouchMenu {views} {sorting} {tools}>{@render mobileCommands()}</FilesTouchMenu>
    {:else if mobile}{@render mobileCommands()}{/if}
    {#if finder}
      <div class="finder-extra-actions">
        {@render upload()}
        <button type="button" disabled={loading || busy} onclick={onRefresh}>Refresh</button>
      </div>
    {/if}
    {#if !explorer && !finder}{@render upload()}{/if}
    <button type="button" onclick={onNewTab}>{@render glyph("tab")}New tab</button>
    <button type="button" onclick={onOpenQuickJump}>{@render glyph("jump")}Quick jump</button>
    <button type="button" aria-pressed={bookmarked} onclick={onToggleBookmark}>{@render glyph("bookmark")}{bookmarked ? "Remove bookmark" : "Bookmark folder"}</button>
    {#if !ios}{@render tools()}{/if}
    {#if canUndo || canRedo}
      <hr />
      <button type="button" disabled={!canUndo || busy} onclick={onUndo}>{@render glyph("undo")}Undo</button>
      <button type="button" disabled={!canRedo || busy} onclick={onRedo}>{@render glyph("redo")}Redo</button>
    {/if}
    {#if !explorer}
      <hr />
      <button type="button" aria-pressed={showHidden} onclick={onToggleHidden}>{@render glyph("hidden")}Hidden files</button>
      {#if !ios}{@render sorting()}{/if}
      {#if finder}<fieldset class="compact-views"><legend>View</legend>{@render views()}</fieldset>{/if}
    {/if}
  </FilesMenu>
{/snippet}
{#snippet history()}
  {#if explorer || finder}
    <button type="button" class="file-command sidebar-switch" title="Toggle sidebar" aria-label="Toggle sidebar"
      aria-expanded={sidebarOpen} onclick={() => { sidebarOpen = !sidebarOpen; }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h18v16H3zM10 4v16"/></svg>
    </button>
  {/if}
  {#if !mobile}
    <button type="button" class="file-command" aria-label="Go back" title="Go back" disabled={!canGoBack || busy} onclick={onGoBack}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7"/></svg>
    </button>
    <button type="button" class="file-command" aria-label="Go forward" title="Go forward" disabled={!canGoForward || busy} onclick={onGoForward}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7"/></svg>
    </button>
    <button type="button" class="file-command" aria-label="Go to parent folder" title="Go to parent folder" disabled={!canGoParent || busy} onclick={onGoParent}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 11 7-7 7 7m-7-7v16"/></svg>
    </button>
  {/if}
  <FilesLocation bind:this={location} {path} {pathSegments} {busy} {onNavigate} {onCopyPath} />
{/snippet}

{#if finder}<FinderRailToggle />{/if}
<header data-window-grip={finder || undefined} class="files-toolbar" class:finder-toolbar={finder} class:explorer-cmdbar={explorer} class:ios-files-top={ios}>
  <div class="files-nav">{@render history()}</div>
  <div class="files-tools">
    {#if explorer}
      <FilesMenu label="New" disabled={loading || busy}>{@render newFolder()}{@render upload()}</FilesMenu>
      <FilesMenu label="Sort">{@render sorting()}</FilesMenu>
      <FilesMenu label="View">
        {@render views()}<hr />
        <button type="button" aria-pressed={showHidden} onclick={onToggleHidden}>Hidden files</button>
      </FilesMenu>
    {:else}
      {#if finder}
        <div class="file-modes" role="group" aria-label="Finder view mode">
          {#each VIEW_MODES as mode, i}
            <button type="button" class="file-command" title={viewModeLabel(mode)} aria-label={viewModeLabel(mode)}
              aria-pressed={viewMode === mode} onclick={() => onViewMode(mode)}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d={["M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z","M4 6h16M4 12h16M4 18h16",
                  "M4 5h16v14H4zM10 5v14M4 12h16","M5 5v14M5 9h5M5 15h5M10 9h9M10 15h9"][i]}/>
              </svg>
            </button>
          {/each}
        </div>
      {:else}
        {#if ios}<div class="touch-modes" role="group" aria-label="View">{@render views()}</div>{/if}
        <FilesMenu label="View">{@render views()}</FilesMenu>
      {/if}
      {#if !ios}{@render newFolder(finder || mobile)}{/if}
      {#if finder}
        <button type="button" class="file-command finder-secondary" title="Upload files" aria-label="Upload files" disabled={loading || busy} onclick={onTriggerUpload}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M4 16v4h16v-4"/></svg>
        </button>
      {/if}
    {/if}
    {#if !mobile}
    <button type="button" class="file-command" class:finder-secondary={finder} aria-label="Refresh" title="Refresh" disabled={loading || busy} onclick={onRefresh}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 5v6h-6M20 11a8 8 0 1 0-1 5"/></svg>
    </button>
    {/if}
    {@render more()}
  </div>
  <div class="folder-search">
    {#if finder || ios}
      <svg class="finder-search-icon" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="10" cy="10" r="6.75"/><path d="m15 15 6 6"/>
      </svg>
      <svg class="finder-filter-icon" class:active={fileType !== "all"} viewBox="0 0 24 24" aria-hidden="true">
        <path d="M3 6h18M6 12h12M10 18h4"/>
      </svg>
    {/if}
    <input bind:this={filter} aria-label={`Search ${folderTitle}`} type="search" bind:value={filterText} placeholder="Search" />
    <FilesTypeFilter bind:fileType />
  </div>
</header>
