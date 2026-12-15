<script lang="ts">
  import FilesTypeFilter from "./FilesTypeFilter.svelte";
  import type { FileTypeFilter } from "./files-entry-meta.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import { viewModeLabel } from "./files-select-actions.ts";

  export type FilesViewMode = "list" | "grid" | "columns" | "tree";
  export type PathCrumb = { label: string; path: string };
  const VIEW_MODES: readonly FilesViewMode[] = ["grid", "list", "columns", "tree"];

  let {
    uid, variant, path, folderTitle, pathSegments, canGoParent,
    canGoBack = false, canGoForward = false, loading, busy, viewMode,
    previewOpen = false, splitOpen = false, opsOpen = false, storageOpen = false,
    bookmarked = false, shelfCount = 0,
    canUndo = false, canRedo = false,
    fileType = $bindable<FileTypeFilter>("all"), filterText = $bindable(""), sidebarOpen = $bindable(false), creatingFolder,
    sortField = "name", sortDir = "asc", showHidden = true,
    onSortField, onToggleSortDir, onToggleHidden,
    onGoParent, onGoBack, onGoForward, onNavigate, onViewMode, onTogglePreview,
    onTriggerUpload, onToggleNewFolder, onRefresh, onToggleBookmark,
    onNewTab, onToggleSplit, onToggleOps, onToggleShelf, onToggleStorage,
    onOpenQuickJump, onOpenCommandPalette, onUndo, onRedo,
  }: {
    uid: string; variant: FilesPresentation; path: string; folderTitle: string;
    pathSegments: readonly PathCrumb[]; canGoParent: boolean; canGoBack?: boolean;
    canGoForward?: boolean; loading: boolean; busy: boolean; viewMode: FilesViewMode;
    previewOpen?: boolean; splitOpen?: boolean; opsOpen?: boolean; storageOpen?: boolean;
    bookmarked?: boolean; shelfCount?: number;
    canUndo?: boolean; canRedo?: boolean; fileType?: FileTypeFilter; filterText: string; sidebarOpen: boolean;
    sortField?: "name" | "size" | "mtime" | "kind"; sortDir?: "asc" | "desc"; showHidden?: boolean;
    onSortField?: (field: "name" | "size" | "mtime" | "kind") => void;
    onToggleSortDir?: () => void; onToggleHidden?: () => void;
    creatingFolder: boolean; onGoParent: () => void; onGoBack?: () => void;
    onGoForward?: () => void; onNavigate: (p: string) => void;
    onViewMode: (m: FilesViewMode) => void; onTogglePreview?: () => void;
    onTriggerUpload?: () => void; onToggleNewFolder: () => void; onRefresh: () => void;
    onToggleBookmark?: () => void;
    onNewTab?: () => void; onToggleSplit?: () => void; onToggleOps?: () => void;
    onToggleShelf?: () => void; onToggleStorage?: () => void;
    onOpenQuickJump?: () => void; onOpenCommandPalette?: () => void;
    onUndo?: () => void; onRedo?: () => void;
  } = $props();

  let editingPathBar = $state(false);
  let addressInput = $state("");
  let actionsOpen = $state(false);
  let explorerMenu = $state<"new" | "view" | "sort" | "more" | null>(null);
  let addressEl = $state<HTMLInputElement | undefined>(undefined);
  let filterEl = $state<HTMLInputElement | undefined>(undefined);

  export function focusAddressBar() {
    addressInput = path;
    editingPathBar = true;
    queueMicrotask(() => { addressEl?.focus(); addressEl?.select(); });
  }
  export function focusFilterInput() {
    filterEl?.focus();
    filterEl?.select();
  }
  function submitAddressBar(event: SubmitEvent) {
    event.preventDefault();
    const target = addressInput.trim();
    if (target) onNavigate(target);
    editingPathBar = false;
  }
  function runMobileAction(fn?: () => void) {
    actionsOpen = false;
    fn?.();
  }
</script>

{#if variant === "finder"}
  <header class="finder-toolbar" role="toolbar" aria-label="Finder toolbar">
    <div class="finder-nav-group">
      <button type="button" class="finder-icon-btn nav-toggle-btn" aria-expanded={sidebarOpen} aria-label="Toggle sidebar" onclick={() => { sidebarOpen = !sidebarOpen; }}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-list" /></svg>
      </button>
      {#if onGoBack}
        <button type="button" class="finder-icon-btn" aria-label="Go back" title="Back (Alt+Left)" disabled={!canGoBack || busy} onclick={onGoBack}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-left" /></svg>
        </button>
      {/if}
      {#if onGoForward}
        <button type="button" class="finder-icon-btn" aria-label="Go forward" title="Forward (Alt+Right)" disabled={!canGoForward || busy} onclick={onGoForward}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
        </button>
      {/if}
      <button type="button" class="finder-icon-btn" aria-label="Go to parent folder" title="Parent folder (Alt+Up)" disabled={!canGoParent || busy} onclick={onGoParent}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-arrowup" /></svg>
      </button>
      {#if editingPathBar}
        <form class="explorer-addr-form finder-addr-form" onsubmit={submitAddressBar}>
          <label class="sr-only" for={`${uid}-finder-addr`}>Folder address</label>
          <input id={`${uid}-finder-addr`} bind:this={addressEl} type="text" bind:value={addressInput} onblur={() => { editingPathBar = false; }} onkeydown={(e) => { if (e.key === "Escape") editingPathBar = false; }} />
          <button type="submit" class="compact-btn">Go</button>
        </form>
      {:else}
        <nav class="finder-crumbs" aria-label="Folder breadcrumbs" ondblclick={focusAddressBar}>
          {#each pathSegments as crumb, i (crumb.path)}
            {#if i > 0}<span class="crumb-sep" aria-hidden="true">/</span>{/if}
            <button type="button" class="finder-crumb" title={crumb.path} onclick={() => onNavigate(crumb.path)}>{crumb.label}</button>
          {/each}
        </nav>
      {/if}
      {#if onToggleBookmark}
        <button
          type="button"
          class="finder-icon-btn finder-star-btn"
          class:is-starred={bookmarked}
          aria-label={bookmarked ? "Remove folder bookmark" : "Pin folder to Bookmarks"}
          aria-pressed={bookmarked}
          title={bookmarked ? "Remove from Bookmarks" : "Pin to Bookmarks"}
          disabled={loading}
          onclick={onToggleBookmark}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M12 3.5l2.7 5.5 6.1.9-4.4 4.3 1 6.1L12 17.4l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9L12 3.5z" fill={bookmarked ? "currentColor" : "none"} />
          </svg>
        </button>
      {/if}
    </div>

    <div class="finder-right-group">
      <div class="finder-segment" role="group" aria-label="Finder view mode">
        {#each VIEW_MODES as mode (mode)}
          {@const label = viewModeLabel(mode)}
          <button type="button" class:active={viewMode === mode} aria-pressed={viewMode === mode} aria-label={label} title={label} onclick={() => onViewMode(mode)}>
            {#if mode === "columns"}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16M10 6v12" /></svg>
            {:else if mode === "tree"}
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 5v14M5 9h5M5 15h5M10 9h9M10 15h9M10 5h9" /></svg>
            {:else}
              <svg viewBox="0 0 24 24" aria-hidden="true"><use href={mode === "grid" ? "#g-grid" : "#g-list"} /></svg>
            {/if}
          </button>
        {/each}
      </div>

      <div class="finder-actions">
        <button type="button" class="finder-icon-btn is-primary-plus" aria-label="New Folder" title="New Folder" aria-expanded={creatingFolder} disabled={loading || busy} onclick={onToggleNewFolder}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-plus" /></svg>
        </button>
        {#if onTriggerUpload}
          <button type="button" class="finder-icon-btn" aria-label="Upload files" title="Upload files" disabled={loading || busy} onclick={onTriggerUpload}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 15V4M7.5 8.5L12 4l4.5 4.5M4 16v2.5A1.5 1.5 0 005.5 20h13a1.5 1.5 0 001.5-1.5V16" /></svg>
          </button>
        {/if}
        {#if onToggleSplit}
          <button type="button" class="finder-icon-btn" class:active={splitOpen} aria-label="Split" aria-pressed={splitOpen} title="Toggle split pane (Ctrl+Shift+S)" onclick={onToggleSplit}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="4.5" width="17" height="15" rx="2.5" /><path d="M12 4.5v15" /></svg>
          </button>
        {/if}
        {#if onTogglePreview}
          <button type="button" class="finder-icon-btn" class:active={previewOpen} aria-label="Quick Look" title="Quick Look (Space)" aria-pressed={previewOpen} disabled={loading} onclick={onTogglePreview}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="2.5" /></svg>
          </button>
        {/if}
        {#if onToggleOps}
          <button type="button" class="finder-icon-btn" class:active={opsOpen} aria-label="Host search and transfer" aria-pressed={opsOpen} title="Host search & transfer" disabled={loading} onclick={onToggleOps}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 7h11M15 4l3 3-3 3M17 17H6M9 14l-3 3 3 3" /></svg>
          </button>
        {/if}
        {#if onToggleStorage}
          <button type="button" class="finder-icon-btn" class:active={storageOpen} aria-label="Storage analyzer" aria-pressed={storageOpen} title="Storage analyzer" disabled={loading} onclick={onToggleStorage}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5a8.5 8.5 0 108.5 8.5h-8.5V3.5z" /><path d="M15.5 4.2A8.5 8.5 0 0119.8 8.5h-4.3V4.2z" /></svg>
          </button>
        {/if}
        {#if onToggleShelf && shelfCount > 0}
          <button type="button" class="finder-icon-btn active" aria-label={`Shelf (${shelfCount})`} title={`Drop Zone shelf (${shelfCount})`} onclick={onToggleShelf}>
            <span class="toolbar-pill-count">{shelfCount}</span>
          </button>
        {/if}
        {#if onUndo && (canUndo || canRedo)}
          <button type="button" class="finder-icon-btn" aria-label="Undo" title="Undo (Ctrl+Z)" disabled={!canUndo || busy} onclick={onUndo}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 8H4v5M4 13a8 8 0 101.6-4.8" /></svg>
          </button>
        {/if}
        {#if onRedo && (canUndo || canRedo)}
          <button type="button" class="finder-icon-btn" aria-label="Redo" title="Redo (Ctrl+Shift+Z)" disabled={!canRedo || busy} onclick={onRedo}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 8h5v5M20 13a8 8 0 11-1.6-4.8" /></svg>
          </button>
        {/if}
        {#if onOpenCommandPalette}
          <button type="button" class="finder-icon-btn" aria-label="Files command palette" title="Commands (Ctrl+Shift+P)" onclick={onOpenCommandPalette}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 3a3 3 0 00-3 3v12a3 3 0 003 3 3 3 0 003-3 3 3 0 00-3-3H6a3 3 0 00-3 3 3 3 0 003 3 3 3 0 003-3V6a3 3 0 00-3-3 3 3 0 00-3 3 3 3 0 003 3h12a3 3 0 003-3 3 3 0 00-3-3z" /></svg>
          </button>
        {/if}
      </div>

      <label class="finder-search">
        <span class="sr-only">Filter {folderTitle}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
        <input id={`${uid}-finder-filter`} bind:this={filterEl} type="search" bind:value={filterText} placeholder="Search" />
      </label>
    </div>
  </header>
{:else if variant === "explorer"}
  <div class="explorer-chrome">
    <div class="explorer-cmdbar" role="toolbar" aria-label="File Explorer commands">
      <div class="win-menu-host">
        <button type="button" class="win-cmd" aria-expanded={explorerMenu === "new"} aria-haspopup="menu" disabled={loading || busy} onclick={() => { explorerMenu = explorerMenu === "new" ? null : "new"; }}>New</button>
        {#if explorerMenu === "new"}
          <div class="win-menu" role="menu" aria-label="New">
            <button type="button" role="menuitem" onclick={() => { explorerMenu = null; onToggleNewFolder(); }}>New folder</button>
            {#if onTriggerUpload}<button type="button" role="menuitem" disabled={loading || busy} onclick={() => { explorerMenu = null; onTriggerUpload(); }}>Upload</button>{/if}
          </div>
        {/if}
      </div>
      {#if onSortField}
        <div class="win-menu-host">
          <button type="button" class="win-cmd" aria-expanded={explorerMenu === "sort"} aria-haspopup="menu" onclick={() => { explorerMenu = explorerMenu === "sort" ? null : "sort"; }}>Sort</button>
          {#if explorerMenu === "sort"}
            <div class="win-menu" role="menu" aria-label="Sort">
              <button type="button" role="menuitemradio" aria-checked={sortField === "name"} onclick={() => { onSortField("name"); explorerMenu = null; }}>Name</button>
              <button type="button" role="menuitemradio" aria-checked={sortField === "mtime"} onclick={() => { onSortField("mtime"); explorerMenu = null; }}>Date modified</button>
              <button type="button" role="menuitemradio" aria-checked={sortField === "kind"} onclick={() => { onSortField("kind"); explorerMenu = null; }}>Type</button>
              <button type="button" role="menuitemradio" aria-checked={sortField === "size"} onclick={() => { onSortField("size"); explorerMenu = null; }}>Size</button>
              <button type="button" role="menuitem" onclick={() => { onToggleSortDir?.(); explorerMenu = null; }}>{sortDir === "asc" ? "Ascending" : "Descending"}</button>
            </div>
          {/if}
        </div>
      {/if}
      <div class="win-menu-host">
        <button type="button" class="win-cmd" aria-expanded={explorerMenu === "view"} aria-haspopup="menu" onclick={() => { explorerMenu = explorerMenu === "view" ? null : "view"; }}>View</button>
        {#if explorerMenu === "view"}
          <div class="win-menu" role="menu" aria-label="View">
            <button type="button" role="menuitemradio" aria-checked={viewMode === "list"} onclick={() => { onViewMode("list"); explorerMenu = null; }}>Details</button>
            <button type="button" role="menuitemradio" aria-checked={viewMode === "grid"} onclick={() => { onViewMode("grid"); explorerMenu = null; }}>Large icons</button>
            <button type="button" role="menuitemradio" aria-checked={viewMode === "columns"} onclick={() => { onViewMode("columns"); explorerMenu = null; }}>Columns</button>
            {#if onToggleHidden}<button type="button" role="menuitemcheckbox" aria-checked={showHidden} onclick={() => { onToggleHidden(); explorerMenu = null; }}>Hidden items</button>{/if}
          </div>
        {/if}
      </div>
      <div class="win-menu-host">
        <button type="button" class="win-cmd" aria-expanded={explorerMenu === "more"} aria-haspopup="menu" aria-label="More commands" onclick={() => { explorerMenu = explorerMenu === "more" ? null : "more"; }}>More</button>
        {#if explorerMenu === "more"}
          <div class="win-menu" role="menu" aria-label="More commands">
            {#if onNewTab}<button type="button" role="menuitem" onclick={() => { explorerMenu = null; onNewTab(); }}>New tab</button>{/if}
            {#if onToggleSplit}<button type="button" role="menuitem" onclick={() => { explorerMenu = null; onToggleSplit(); }}>{splitOpen ? "Close split view" : "Split view"}</button>{/if}
            {#if onOpenQuickJump}<button type="button" role="menuitem" onclick={() => { explorerMenu = null; onOpenQuickJump(); }}>Quick jump</button>{/if}
            {#if onOpenCommandPalette}<button type="button" role="menuitem" onclick={() => { explorerMenu = null; onOpenCommandPalette(); }}>Commands</button>{/if}
            {#if onToggleOps}<button type="button" role="menuitem" onclick={() => { explorerMenu = null; onToggleOps(); }}>Search and transfer</button>{/if}
            {#if onUndo}<button type="button" role="menuitem" disabled={!canUndo || busy} onclick={() => { explorerMenu = null; onUndo(); }}>Undo</button>{/if}
            {#if onRedo}<button type="button" role="menuitem" disabled={!canRedo || busy} onclick={() => { explorerMenu = null; onRedo(); }}>Redo</button>{/if}
            <button type="button" role="menuitem" aria-expanded={sidebarOpen} onclick={() => { sidebarOpen = !sidebarOpen; explorerMenu = null; }}>Navigation pane</button>
          </div>
        {/if}
      </div>
      <label class="win-search">
        <span class="sr-only" id={`${uid}-filter-label`}>Search {folderTitle}</span>
        <input id={`${uid}-filter`} bind:this={filterEl} class="explorer-filter" type="search" bind:value={filterText} aria-labelledby={`${uid}-filter-label`} placeholder={`Search ${folderTitle}`} />
      </label>
      {#if onTogglePreview}
        <button type="button" class="win-cmd win-details" class:active={previewOpen} aria-pressed={previewOpen} aria-label="Details pane" disabled={loading} onclick={onTogglePreview}>Details</button>
      {/if}
    </div>
    <div class="explorer-addr-row">
      {#if onGoBack}<button type="button" class="win-nav" aria-label="Go back" disabled={!canGoBack || busy} onclick={onGoBack}>&#8592;</button>{/if}
      {#if onGoForward}<button type="button" class="win-nav" aria-label="Go forward" disabled={!canGoForward || busy} onclick={onGoForward}>&#8594;</button>{/if}
      <button type="button" class="win-nav" aria-label="Up one level" disabled={!canGoParent || busy} onclick={onGoParent}>&#8593;</button>
      {#if editingPathBar}
        <form class="explorer-addr-form" onsubmit={submitAddressBar}>
          <label class="sr-only" for={`${uid}-addr`}>Folder address</label>
          <input id={`${uid}-addr`} bind:this={addressEl} type="text" bind:value={addressInput} onblur={() => { editingPathBar = false; }} onkeydown={(e) => { if (e.key === "Escape") editingPathBar = false; }} />
          <button type="submit">Go</button>
        </form>
      {:else}
        <div class="explorer-address" role="navigation" aria-label="Explorer address bar">
          <span class="explorer-root-tag">This PC</span>
          {#each pathSegments as crumb (crumb.path)}
            <span class="crumb-sep" aria-hidden="true">&gt;</span>
            <button type="button" class="crumb-btn" onclick={() => onNavigate(crumb.path)}>{crumb.label}</button>
          {/each}
          <button type="button" class="addr-edit-btn" aria-label="Edit path" onclick={focusAddressBar}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 17.5V20h2.5L17 9.5 14.5 7 4 17.5zM19.7 6.8a1 1 0 000-1.4l-1.1-1.1a1 1 0 00-1.4 0l-1 1 2.5 2.5 1-1z" /></svg>
          </button>
        </div>
      {/if}
      <button type="button" class="win-nav" aria-label="Refresh" disabled={loading || busy} onclick={onRefresh}>&#8635;</button>
    </div>
  </div>
{:else if variant === "ios-files"}
  <div class="ios-files-top">
    <nav class="ios-folder-path" aria-label="Folder breadcrumbs">
      {#each pathSegments as crumb, index (crumb.path)}
        {#if index > 0}<svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-right" /></svg>{/if}
        {#if index === pathSegments.length - 1}
          <strong aria-current="location">{crumb.label}</strong>
        {:else}
          <button type="button" disabled={busy} onclick={() => onNavigate(crumb.path)}>{crumb.label}</button>
        {/if}
      {/each}
    </nav>
    <div class="ios-files-bar">
      <button type="button" class="ios-pill-btn" aria-label="Go to parent folder" disabled={!canGoParent || busy} onclick={onGoParent}>Up</button>
      <div class="ios-seg" role="group" aria-label="View style">
        <button type="button" class:active={viewMode === "list"} aria-pressed={viewMode === "list"} onclick={() => onViewMode("list")}>List</button>
        <button type="button" class:active={viewMode === "grid"} aria-pressed={viewMode === "grid"} onclick={() => onViewMode("grid")}>Icons</button>
      </div>
      <button type="button" class="ios-pill-btn" aria-expanded={actionsOpen} aria-pressed={actionsOpen} onclick={() => { actionsOpen = !actionsOpen; }}>Actions</button>
    </div>
    <div class="folder-search">
    <label class="ios-search-pill">
      <span class="sr-only">Filter {folderTitle}</span>
      <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
      <input bind:this={filterEl} type="search" bind:value={filterText} placeholder={`Search ${folderTitle}`} />
    </label>
    <FilesTypeFilter bind:fileType />
    </div>
  </div>
  {#if actionsOpen}
    <div class="ios-actions-sheet" role="group" aria-label="Files actions">
      {#if onTriggerUpload}
        <button type="button" class="ios-action-row" aria-label="Upload files" disabled={loading || busy} onclick={() => runMobileAction(onTriggerUpload)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-arrowup" /></svg><span>Upload files</span>
        </button>
      {/if}
      <button type="button" class="ios-action-row" aria-expanded={creatingFolder} disabled={loading || busy} onclick={() => runMobileAction(onToggleNewFolder)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-plus" /></svg><span>New folder</span>
      </button>
      {#if onNewTab}
        <button type="button" class="ios-action-row" onclick={() => runMobileAction(onNewTab)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-plus" /></svg><span>New tab</span>
        </button>
      {/if}
      {#if onToggleSplit}
        <button type="button" class="ios-action-row" onclick={() => runMobileAction(onToggleSplit)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-grid" /></svg><span>{splitOpen ? "Close Split View" : "Split View"}</span>
        </button>
      {/if}
      {#if onOpenQuickJump}
        <button type="button" class="ios-action-row" onclick={() => runMobileAction(onOpenQuickJump)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg><span>Quick Jump</span>
        </button>
      {/if}
      {#if onToggleShelf}
        <button type="button" class="ios-action-row" onclick={() => runMobileAction(onToggleShelf)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder" /></svg><span>Drop Zone Shelf{#if shelfCount > 0} ({shelfCount}){/if}</span>
        </button>
      {/if}
      {#if onToggleOps}
        <button type="button" class="ios-action-row" onclick={() => runMobileAction(onToggleOps)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-share" /></svg><span>{opsOpen ? "Hide Search & Transfer" : "Search & Transfer"}</span>
        </button>
      {/if}
      {#if onTogglePreview}
        <button type="button" class="ios-action-row" aria-pressed={previewOpen} disabled={loading} onclick={() => runMobileAction(onTogglePreview)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-photo" /></svg><span>{previewOpen ? "Close Quick Look" : "Quick Look"}</span>
        </button>
      {/if}
    </div>
  {/if}
{:else if variant === "android-files"}
  <div class="m3-files-top">
    <div class="m3-crumb-strip" role="navigation" aria-label="Folder breadcrumbs">
      {#each pathSegments as crumb (crumb.path)}
        <button type="button" class="m3-crumb-chip" onclick={() => onNavigate(crumb.path)}>{crumb.label}</button>
      {/each}
    </div>
    <div class="m3-files-actions">
      <div class="folder-search">
      <label class="sr-only" for={`${uid}-m3-filter`}>Filter files</label>
      <input id={`${uid}-m3-filter`} bind:this={filterEl} class="m3-files-search" type="search" bind:value={filterText} placeholder="Filter this folder" />
      <FilesTypeFilter bind:fileType />
      </div>
      <button type="button" class="m3-tonal-btn" onclick={() => onViewMode(viewMode === "grid" ? "list" : "grid")}>{viewMode === "grid" ? "List" : "Grid"}</button>
      {#if onToggleSplit}<button type="button" class="m3-tonal-btn" onclick={onToggleSplit}>Split</button>{/if}
      {#if onTriggerUpload}<button type="button" class="m3-tonal-btn" disabled={loading || busy} onclick={onTriggerUpload}>Upload</button>{/if}
      <button type="button" class="m3-tonal-btn" aria-expanded={creatingFolder} disabled={loading || busy} onclick={onToggleNewFolder}>New folder</button>
    </div>
  </div>
{:else}
  <header class="feature-header dash-files-head">
    <div class="path-group">
      <span class="dash-head-label">Files</span>
      <code class="current-path" title={path}>{path}</code>
    </div>
    <div class="actions">
      {#if onGoBack}<button type="button" disabled={!canGoBack || busy} onclick={onGoBack}>Back</button>{/if}
      {#if onGoForward}<button type="button" disabled={!canGoForward || busy} onclick={onGoForward}>Fwd</button>{/if}
      <button type="button" disabled={!canGoParent || busy} onclick={onGoParent}>Up</button>
      <button type="button" class:active={viewMode === "list"} onclick={() => onViewMode("list")}>List</button>
      <button type="button" class:active={viewMode === "grid"} onclick={() => onViewMode("grid")}>Grid</button>
      {#if onNewTab}<button type="button" onclick={onNewTab}>+ Tab</button>{/if}
      {#if onToggleSplit}<button type="button" class:active={splitOpen} onclick={onToggleSplit}>Split</button>{/if}
      {#if onOpenQuickJump}<button type="button" onclick={onOpenQuickJump}>Jump</button>{/if}
      {#if onToggleOps}<button type="button" class:active={opsOpen} onclick={onToggleOps}>Transfer</button>{/if}
      {#if onTogglePreview}<button type="button" class:active={previewOpen} aria-pressed={previewOpen} disabled={loading} onclick={onTogglePreview}>Preview</button>{/if}
      {#if onTriggerUpload}<button type="button" disabled={loading || busy} onclick={onTriggerUpload}>Upload</button>{/if}
      <button type="button" aria-expanded={creatingFolder} disabled={loading || busy} onclick={onToggleNewFolder}>New folder</button>
      <button type="button" disabled={loading || busy} onclick={onRefresh}>{loading ? "Loading..." : "Refresh"}</button>
    </div>
  </header>
{/if}
