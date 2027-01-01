<script lang="ts">
  import { FILE_DRAG_TYPE, readFileDrag } from "../shell/file-drag.ts";
  import { bytes } from "../format.ts";
  import type { FilesPresentation } from "../shell/shell-design.ts";
  import type { FsUsageInfo } from "./files-extended-api.ts";
  import type { FolderBookmark } from "./files-bookmarks.ts";

  const PLACE_GLYPHS = ["g-folder", "g-disk", "g-share", "g-clock"] as const;

  let {
    mode,
    variant,
    currentPath,
    parent,
    parentTitle,
    sidebarOpen = false,
    roots = [],
    bookmarks = [],
    itemCount = 0,
    selectedCount = 0,
    selectedName = null,
    diskUsage: reportedUsage = null,
    usageLoading = false, usageFolder,
    shelfCount = 0,
    splitOpen = false,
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
    variant: FilesPresentation;
    currentPath: string;
    parent: string | null;
    parentTitle: string;
    sidebarOpen?: boolean;
    roots?: readonly { label: string; path: string }[];
    bookmarks?: readonly FolderBookmark[];
    itemCount?: number;
    selectedCount?: number;
    selectedName?: string | null;
    diskUsage?: FsUsageInfo | null;
    usageLoading?: boolean; usageFolder?: string;
    shelfCount?: number;
    splitOpen?: boolean;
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

  const usageId = $props.id();
  let dropzoneHover = $state(false);

  let dedupedRoots = $derived.by(() => {
    const seen = new Set<string>();
    return roots.filter((r) => {
      if (seen.has(r.path)) return false;
      seen.add(r.path);
      return true;
    });
  });

  // Keep the single initial usage request. Reusing a folder total for another
  // location is misleading, and scanning every directory can be expensive.
  let diskUsage = $derived(reportedUsage?.kind === "folder" && reportedUsage.path
    && reportedUsage.path !== currentPath ? null : reportedUsage);
  let duplicateParent = $derived(variant === "ios-files" && dedupedRoots.some(place => place.path === parent));

  let usageLabel = $derived.by(() => {
    if (!diskUsage) return "Storage";
    if (diskUsage.kind === "disk") {
      return `${bytes(diskUsage.used)} / ${bytes(diskUsage.total)}`;
    }
    const count = `${diskUsage.files} ${diskUsage.files === 1 ? "file" : "files"}`;
    return variant === "finder" || variant === "ios-files"
      ? `${bytes(diskUsage.bytes)} · ${count} incl. subfolders`
      : `${bytes(diskUsage.bytes)} (${count})`;
  });

  let usagePct = $derived(
    diskUsage?.kind === "disk" ? Math.round(diskUsage.ratio * 100) : null,
  );

  function handleDropzoneOver(event: DragEvent) {
    if (!event.dataTransfer?.types.includes(FILE_DRAG_TYPE)) return;
    event.preventDefault();
    event.stopPropagation();
    dropzoneHover = true;
  }

  function handleDropzoneDrop(event: DragEvent) {
    const drag = readFileDrag(event);
    dropzoneHover = false;
    if (!drag || !onDropToShelf) return;
    event.preventDefault();
    event.stopPropagation();
    onDropToShelf(drag);
  }
</script>

{#snippet workspaceActions()}
  {#if onToggleSplit}
    <button type="button" class="place-item" class:active={splitOpen} aria-pressed={splitOpen} onclick={onToggleSplit}>
      <span class="place-glyph" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
          <rect x="3" y="4" width="18" height="16" rx="3" /><path d="M12 4v16" />
        </svg>
      </span>
      <span class="place-label">Split View</span>
    </button>
  {/if}
  {#if onOpenCommandPalette}
    <button type="button" class="place-item" onclick={onOpenCommandPalette}>
      <span class="place-glyph" aria-hidden="true">
        <svg viewBox="0 0 24 24"><use href="#g-sliders" /></svg>
      </span>
      <span class="place-label">Commands</span>
      <span class="sidebar-kbd">Ctrl+Shift+P</span>
    </button>
  {/if}
{/snippet}

{#if mode === "sidebar"}
  <aside
    class="files-sidebar"
    class:open={sidebarOpen}
    aria-label={variant === "finder" ? "Finder Favourites" : "Quick access"}
  >
    {#if variant === "ios-files"}
      <div class="sidebar-actions" role="group" aria-label="Workspace">
        {@render workspaceActions()}
      </div>
    {/if}
    {#if variant !== "explorer" && onOpenQuickJump}
      <button type="button" class="place-item folder-jump" onclick={onOpenQuickJump}>
        <span class="place-glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24"><use href="#g-search" /></svg>
        </span>
        <span class="place-label">Quick Jump</span>
        <span class="sidebar-kbd">Ctrl+K</span>
      </button>
    {/if}

    {#if variant !== "ios-files"}
      <p class="sidebar-group-title">{variant === "finder" ? "Favourites" : "Quick access"}</p>
    {/if}
    {#each dedupedRoots as place, i (place.path)}
      <button
        type="button"
        class="place-item"
        class:active={currentPath === place.path}
        aria-current={variant !== "explorer" && currentPath === place.path ? "location" : undefined}
        title={variant !== "explorer" ? place.label : undefined}
        data-drop-dir={place.path}
        onclick={() => onNavigate(place.path)}
      >
        <span class="place-glyph" aria-hidden="true">
          <svg viewBox="0 0 24 24"><use href={`#${PLACE_GLYPHS[i % PLACE_GLYPHS.length]}`} /></svg>
        </span>
        <span class="place-label">{place.label}</span>
      </button>
    {/each}
    {#if variant !== "finder" && parent && !duplicateParent}
      <button type="button" class="place-item" data-drop-dir={parent} onclick={onGoParent}>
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
            aria-current={variant !== "explorer" && currentPath === bm.path ? "location" : undefined}
            data-drop-dir={bm.path}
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

    {#if variant === "finder"}
      <p class="sidebar-group-title">Workspace</p>
      {@render workspaceActions()}
    {/if}
    <p class="sidebar-group-title">Locations</p>
    <div class="sidebar-usage" data-disk-usage={variant === "ios-files" ? undefined : ""}>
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
        {#if variant !== "ios-files" && onRefreshUsage}
          <button
            type="button"
            class="usage-refresh-btn"
            aria-label="Sync disk usage"
            title="Sync disk usage"
            disabled={usageLoading}
            onclick={onRefreshUsage}
          >
            {usageLoading ? "..." : "Sync"}
          </button>
        {/if}
      </div>
      {#if variant !== "ios-files"}
        {#if usagePct !== null}
          <div class="usage-track" role="progressbar" aria-label="Disk usage" aria-valuenow={usagePct} aria-valuemin={0} aria-valuemax={100}>
            <div class="usage-fill" style={`width: ${usagePct}%`}></div>
          </div>
        {/if}
        <p class="usage-text">{usageLabel}</p>
      {/if}
    </div>

    {#if onToggleShelf}
      <!-- svelte-ignore a11y_no_static_element_interactions -->
      <button
        type="button"
        class="sidebar-dropzone"
        class:is-hover={dropzoneHover}
        class:has-items={shelfCount > 0}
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
  <footer class="finder-pathbar" aria-label="Folder summary">
    <div class="footer-meta">
      <span class="status-count">{itemCount} {itemCount === 1 ? "item" : "items"}</span>
      {#if selectedCount > 0}<span class="status-count selection-summary">{selectedCount} selected</span>{/if}
      {#if diskUsage}<span class="status-usage" data-footer-usage>{usageLabel}</span>{/if}
    </div>
  </footer>
{:else if variant === "explorer"}
  <footer class="explorer-statusbar">
    <span>{itemCount} {itemCount === 1 ? "item" : "items"}</span>
    {#if selectedCount > 1}
      <span>{selectedCount} selected</span>
    {:else if selectedName}
      <span class="status-name" title={selectedName}>{selectedName}</span>
    {/if}
    {#if diskUsage}<span class="status-usage" data-footer-usage>{usageLabel}</span>{/if}
  </footer>
{:else}
  {const primary = $derived(variant === "ios-files" && usageFolder ? `Primary folder · ${usageFolder}` : undefined)}
  <footer class="files-compact-footer" aria-label="Folder summary">
    {#if primary}
      <span class="usage-folder" id={usageId} title={currentPath}>{primary}</span>
    {:else}
      <span>{itemCount} {itemCount === 1 ? "item" : "items"}</span>
      {#if selectedCount > 0}<span class="selection-summary">{selectedCount} selected</span>{/if}
    {/if}
    <span class="compact-usage" data-disk-usage>
      {#if usagePct !== null}
        <span class="usage-inline-track" aria-hidden="true">
          <span class="usage-fill" style={`width: ${usagePct}%`}></span>
        </span>
      {/if}
      <span>{diskUsage ? usageLabel : "Storage"}</span>
      {#if onRefreshUsage}
        <button type="button" class="usage-refresh-btn" aria-label="Refresh storage usage" aria-describedby={primary ? usageId : undefined}
          title={primary ? `Refresh storage usage for ${usageFolder}` : "Refresh storage usage"} disabled={usageLoading} onclick={onRefreshUsage}>
          {#if usageLoading}…
          {:else}
            <svg width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 5v6h-6M20 11a8 8 0 1 0-1 5"/>
            </svg>
          {/if}
        </button>
      {/if}
    </span>
  </footer>
{/if}
