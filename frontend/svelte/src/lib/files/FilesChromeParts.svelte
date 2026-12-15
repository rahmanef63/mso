<script lang="ts">
  import { bytes } from "../format.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import type { PathCrumb } from "./FilesChromeHeader.svelte";
  import type { FsUsageInfo } from "./files-extended-api.ts";
  import type { FolderBookmark } from "./files-bookmarks.ts";
  import type { SortDir, SortField } from "./files-meta.ts";

  const PLACE_GLYPHS = ["g-folder", "g-disk", "g-share", "g-clock"] as const;

  let {
    mode,
    uid = "files",
    variant,
    currentPath,
    parent,
    parentTitle,
    sidebarOpen = false,
    filterText = $bindable(""),
    pathSegments = [],
    roots = [],
    bookmarks = [],
    itemCount = 0,
    selectedCount = 0,
    selectedName = null,
    diskUsage = null,
    usageLoading = false,
    shelfCount = 0,
    splitOpen = false,
    sortField = "name",
    sortDir = "asc",
    showHidden = true,
    onSortField,
    onToggleSortDir,
    onToggleHidden,
    onToggleShelf,
    onToggleSplit,
    onOpenQuickJump,
    onOpenStorage,
    onOpenCommandPalette,
    onRemoveBookmark,
    onDropToShelf,
    onRefreshUsage,
    onNavigate,
    onGoParent,
  }: {
    mode: "sidebar" | "footer";
    uid?: string;
    variant: FilesPresentation;
    currentPath: string;
    parent: string | null;
    parentTitle: string;
    sidebarOpen?: boolean;
    filterText?: string;
    pathSegments?: readonly PathCrumb[];
    roots?: readonly { label: string; path: string }[];
    bookmarks?: readonly FolderBookmark[];
    itemCount?: number;
    selectedCount?: number;
    selectedName?: string | null;
    diskUsage?: FsUsageInfo | null;
    usageLoading?: boolean;
    shelfCount?: number;
    splitOpen?: boolean;
    sortField?: SortField;
    sortDir?: SortDir;
    showHidden?: boolean;
    onSortField?: (field: SortField) => void;
    onToggleSortDir?: () => void;
    onToggleHidden?: () => void;
    onToggleShelf?: () => void;
    onToggleSplit?: () => void;
    onOpenQuickJump?: () => void;
    onOpenStorage?: () => void;
    onOpenCommandPalette?: () => void;
    onRemoveBookmark?: (path: string) => void;
    onDropToShelf?: (payload: { dirPath: string; entries: Array<{ name: string; kind: "file" | "dir" }> }) => void;
    onRefreshUsage?: () => void;
    onNavigate: (p: string) => void;
    onGoParent: () => void;
  } = $props();

  let dropzoneHover = $state(false);

  let dedupedRoots = $derived.by(() => {
    const seen = new Set<string>();
    return roots.filter((r) => {
      if (seen.has(r.path)) return false;
      seen.add(r.path);
      return true;
    });
  });

  let usageLabel = $derived.by(() => {
    if (!diskUsage) return "Storage";
    if (diskUsage.kind === "disk") {
      return `${bytes(diskUsage.used)} / ${bytes(diskUsage.total)}`;
    }
    return `${bytes(diskUsage.bytes)} (${diskUsage.files} files)`;
  });

  let usagePct = $derived(
    diskUsage?.kind === "disk" ? Math.round(diskUsage.ratio * 100) : null,
  );

  function handleDropzoneOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes("application/x-mso-files")) return;
    event.preventDefault();
    event.stopPropagation();
    dropzoneHover = true;
  }

  function handleDropzoneDrop(event: DragEvent) {
    const raw = event.dataTransfer?.getData("application/x-mso-files");
    dropzoneHover = false;
    if (!raw || !onDropToShelf) return;
    event.preventDefault();
    event.stopPropagation();
    try {
      const parsed = JSON.parse(raw) as { dirPath?: string; entries?: Array<{ name: string; kind: "file" | "dir" }> };
      if (parsed.dirPath && Array.isArray(parsed.entries) && parsed.entries.length > 0) {
        onDropToShelf({ dirPath: parsed.dirPath, entries: parsed.entries });
      }
    } catch {
      // ignore malformed drag payloads
    }
  }
</script>

{#if mode === "sidebar"}
  <aside
    class="files-sidebar"
    class:open={sidebarOpen}
    aria-label={variant === "finder" ? "Finder Favourites" : "Quick access"}
  >
    {#if variant === "finder"}
      <label class="sidebar-search">
        <span class="sr-only">Filter current folder</span>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
        <input type="search" bind:value={filterText} placeholder="Search" />
      </label>
    {/if}

    <p class="sidebar-group-title">{variant === "finder" ? "Favourites" : "Quick access"}</p>
    {#each dedupedRoots as place, i (place.path)}
      <button
        type="button"
        class="place-item"
        class:active={currentPath === place.path}
        onclick={() => onNavigate(place.path)}
      >
        <span class="place-glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24"><use href={`#${PLACE_GLYPHS[i % PLACE_GLYPHS.length]}`} /></svg>
        </span>
        <span class="place-label">{place.label}</span>
      </button>
    {/each}
    {#if variant !== "finder" && parent}
      <button type="button" class="place-item" onclick={onGoParent}>
        <span class="place-glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24"><use href="#g-chevron-left" /></svg>
        </span>
        <span class="place-label">{parentTitle}</span>
      </button>
    {/if}

    {#if bookmarks.length > 0}
      <p class="sidebar-group-title">Bookmarks</p>
      {#each bookmarks as bm (bm.path)}
        <div class="sidebar-bm-row">
          <button
            type="button"
            class="place-item"
            class:active={currentPath === bm.path}
            title={bm.path}
            onclick={() => onNavigate(bm.path)}
          >
            <span class="place-glyph" aria-hidden="true">
              <svg viewBox="0 0 24 24"><use href="#g-folder" /></svg>
            </span>
            <span class="place-label">{bm.label}</span>
          </button>
          {#if onRemoveBookmark}
            <button
              type="button"
              class="sidebar-bm-remove"
              aria-label={`Remove ${bm.label} bookmark`}
              onclick={() => onRemoveBookmark(bm.path)}
            >
              ×
            </button>
          {/if}
        </div>
      {/each}
    {/if}

    {#if variant !== "explorer"}
    <p class="sidebar-group-title">Workspace</p>
    {#if onOpenQuickJump}
      <button type="button" class="place-item" onclick={onOpenQuickJump}>
        <span class="sidebar-dot is-blue" aria-hidden="true"></span>
        <span class="place-label">Quick Jump</span>
        <span class="sidebar-kbd">Ctrl+K</span>
      </button>
    {/if}
    {#if onToggleSplit}
      <button type="button" class="place-item" class:active={splitOpen} onclick={onToggleSplit}>
        <span class="sidebar-dot is-green" aria-hidden="true"></span>
        <span class="place-label">Split View</span>
      </button>
    {/if}
    {#if onOpenCommandPalette}
      <button type="button" class="place-item" onclick={onOpenCommandPalette}>
        <span class="sidebar-dot is-coral" aria-hidden="true"></span>
        <span class="place-label">Commands</span>
        <span class="sidebar-kbd">Ctrl+Shift+P</span>
      </button>
    {/if}

    {/if}
    <p class="sidebar-group-title">Locations</p>
    <div class="sidebar-usage" data-disk-usage>
      <div class="usage-head">
        <button
          type="button"
          class="usage-host-btn"
          title="Open Storage Analyzer"
          onclick={() => (onOpenStorage ? onOpenStorage() : onRefreshUsage?.())}
        >
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-disk" /></svg>
          <span>{variant === "explorer" ? "This PC" : "This VPS"}</span>
        </button>
        {#if onRefreshUsage}
          <button
            type="button"
            class="usage-refresh-btn"
            aria-label="Refresh disk usage"
            title="Refresh disk usage"
            disabled={usageLoading}
            onclick={onRefreshUsage}
          >
            {usageLoading ? "..." : "Sync"}
          </button>
        {/if}
      </div>
      {#if usagePct !== null}
        <div class="usage-track" role="progressbar" aria-label="Disk usage" aria-valuenow={usagePct} aria-valuemin={0} aria-valuemax={100}>
          <div class="usage-fill" style={`width: ${usagePct}%`}></div>
        </div>
      {/if}
      <p class="usage-text">{usageLabel}</p>
    </div>

    {#if onToggleShelf}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <button
        type="button"
        class="sidebar-dropzone"
        class:is-hover={dropzoneHover}
        class:has-items={shelfCount > 0}
        aria-label={shelfCount > 0 ? `Drop Zone (${shelfCount} parked)` : "Drop Zone shelf"}
        ondragover={handleDropzoneOver}
        ondragleave={() => { dropzoneHover = false; }}
        ondrop={handleDropzoneDrop}
        onclick={onToggleShelf}
      >
        <span class="dropzone-head">
          <span>Dropzone</span>
          {#if shelfCount > 0}<span class="sidebar-pill">{shelfCount}</span>{/if}
        </span>
        <span class="dropzone-hint">
          {shelfCount > 0 ? `${shelfCount} item${shelfCount === 1 ? "" : "s"} ready to move or copy` : "Drag files here, then navigate freely"}
        </span>
      </button>
    {/if}
  </aside>
{:else if variant === "finder"}
  <footer class="finder-pathbar" aria-label="Finder path bar">
    <div class="finder-crumbs">
      {#each pathSegments as crumb, i (crumb.path)}
        {#if i > 0}<span class="crumb-sep" aria-hidden="true">&#8250;</span>{/if}
        <button type="button" class="crumb-btn" onclick={() => onNavigate(crumb.path)}>
          {crumb.label}
        </button>
      {/each}
    </div>
    <div class="footer-meta">
      <span class="status-count">{itemCount} {itemCount === 1 ? "item" : "items"}</span>
      {#if selectedCount > 0}<span class="status-count">{selectedCount} selected</span>{/if}
      {#if diskUsage}<span class="status-usage" data-footer-usage>{usageLabel}</span>{/if}
      {#if onSortField && onToggleSortDir && onToggleHidden}
        <details class="finder-overflow finder-footer-view">
          <summary aria-label="Sort and filter options" title="Sort and filter options">
            <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-sliders" /></svg>
            <span>View</span>
          </summary>
          <div class="overflow-panel" role="group" aria-label="Sort and filter options">
            <div class="sort-group">
              <label class="sort-label" for={`${uid}-sort-field`}>Sort</label>
              <select
                id={`${uid}-sort-field`}
                class="sort-select"
                value={sortField}
                onchange={(e) => onSortField((e.currentTarget as HTMLSelectElement).value as SortField)}
              >
                <option value="name">Name</option>
                <option value="size">Size</option>
                <option value="mtime">Modified</option>
                <option value="kind">Kind</option>
              </select>
              <button
                type="button"
                class="compact-btn"
                aria-label={`Sort order: ${sortDir === "asc" ? "ascending" : "descending"}`}
                onclick={onToggleSortDir}
              >
                {sortDir === "asc" ? "Asc" : "Desc"}
              </button>
            </div>
            <button
              type="button"
              class="compact-btn"
              class:active={showHidden}
              aria-pressed={!showHidden}
              onclick={onToggleHidden}
            >
              {showHidden ? "Hide dotfiles" : "Show dotfiles"}
            </button>
          </div>
        </details>
      {/if}
    </div>
  </footer>
{:else if variant === "explorer"}
  <footer class="explorer-statusbar">
    <span>{itemCount} {itemCount === 1 ? "item" : "items"}</span>
    {#if selectedCount > 1}
      <span>{selectedCount} selected</span>
    {:else if selectedName}
      <span>Selected: {selectedName}</span>
    {/if}
    {#if diskUsage}<span class="status-usage" data-footer-usage>{usageLabel}</span>{/if}
  </footer>
{:else}
  <footer class="files-compact-footer" aria-label="Folder summary">
    <span>{itemCount} {itemCount === 1 ? "item" : "items"}</span>
    {#if selectedCount > 0}<span>{selectedCount} selected</span>{/if}
    <span class="compact-usage" data-disk-usage>
      {#if usagePct !== null}
        <span class="usage-inline-track" aria-hidden="true">
          <span class="usage-fill" style={`width: ${usagePct}%`}></span>
        </span>
      {/if}
      <span>{diskUsage ? usageLabel : "Storage"}</span>
      {#if onRefreshUsage}
        <button type="button" class="usage-refresh-btn" disabled={usageLoading} onclick={onRefreshUsage}>
          {usageLoading ? "..." : diskUsage ? "Refresh" : "Check"}
        </button>
      {/if}
    </span>
  </footer>
{/if}
