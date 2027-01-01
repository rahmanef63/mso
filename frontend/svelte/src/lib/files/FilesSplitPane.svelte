<script lang="ts">
  import { onMount } from "svelte";
  import { bytes } from "../format.ts";
  import { createFilesController, joinFsPath, type FilesState } from "./files-controller.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import { entryVisualFor } from "./files-icon-theme.ts";
  import { entryBadgeText, filterAndSortEntries } from "./files-meta.ts";
  import { pickAction, rangeKeys } from "../shell/pick-gesture.ts";
  import { marqueeSelect } from "../shell/marquee-select.ts";
  import { pathBaseName } from "./files-path-utils.ts";
  import type { SplitDirection } from "./files-workspace-state.ts";

  let {
    uid,
    initialPath,
    primaryPath,
    primarySelectedNames,
    active = false, tapOpens = false,
    splitDirection = "horizontal",
    refreshSignal = 0,
    onFocusPane,
    onPathChange,
    onToggleDirection,
    onTransferFromPrimary,
    onTransferToPrimary,
    onParkEntries,
    previewPath,
    onPreviewFile,
    onClose,
  }: {
    uid: string;
    initialPath: string;
    primaryPath: string;
    primarySelectedNames: readonly string[];
    active?: boolean; tapOpens?: boolean;
    splitDirection?: SplitDirection;
    refreshSignal?: number;
    onFocusPane: () => void;
    onPathChange: (path: string) => void;
    onToggleDirection?: () => void;
    onTransferFromPrimary: (mode: "copy" | "move", destDir: string) => void;
    onTransferToPrimary: (mode: "copy" | "move", fromDir: string, names: string[]) => void;
    onParkEntries: (dirPath: string, entries: FsEntryMeta[]) => void;
    previewPath: string | null;
    onPreviewFile: (fullPath: string, listed: FsEntryMeta) => void;
    onClose: () => void;
  } = $props();

  let paneView = $state<FilesState>({ kind: "loading", path: "~" });
  let paneMode = $state<"list" | "grid">("list");
  let filterText = $state("");
  let selectedNames = $state<Set<string>>(new Set());
  let history = $state<string[]>([]);
  let historyIndex = $state(-1);
  let steppingHistory = false;
  let ctrl: ReturnType<typeof createFilesController> | undefined;
  let lastRefresh = -1;

  let filteredEntries = $derived(
    paneView.kind === "ready"
      ? filterAndSortEntries(paneView.entries, { query: filterText, showHidden: true })
      : [],
  );
  let visibleSelected = $derived(
    [...selectedNames].filter((name) => filteredEntries.some((entry) => entry.name === name)),
  );
  let canBack = $derived(historyIndex > 0);
  let canForward = $derived(historyIndex >= 0 && historyIndex < history.length - 1);

  onMount(() => {
    const startPath = initialPath || "~";
    ctrl = createFilesController((next) => {
      paneView = next;
      if (next.kind === "ready") {
        onPathChange(next.path);
        selectedNames = new Set();
        if (!steppingHistory) {
          const cur = history[historyIndex];
          if (cur !== next.path) {
            const base = history.slice(0, historyIndex + 1);
            history = [...base, next.path].slice(-40);
            historyIndex = history.length - 1;
          }
        }
        steppingHistory = false;
      }
    }, { initialPath: startPath });
    void ctrl.openDir(startPath);
    return () => ctrl?.dispose();
  });

  $effect(() => {
    const sig = refreshSignal;
    if (lastRefresh === -1) {
      lastRefresh = sig;
      return;
    }
    if (sig !== lastRefresh) {
      lastRefresh = sig;
      void ctrl?.refresh();
    }
  });

  function stepHistory(delta: -1 | 1) {
    const targetIdx = historyIndex + delta;
    if (targetIdx < 0 || targetIdx >= history.length) return;
    steppingHistory = true;
    historyIndex = targetIdx;
    void ctrl?.openDir(history[targetIdx]);
  }

  function toggleItem(name: string) {
    const next = new Set(selectedNames);
    if (next.has(name)) next.delete(name);
    else next.add(name);
    selectedNames = next;
  }

  let anchor = $state<string | null>(null);

  let opener: { path: string; button: HTMLButtonElement } | undefined;
  $effect(() => {
    if (opener?.button.isConnected) {
      if (previewPath === null) opener.button.focus();
      else if (previewPath === opener.path) opener.button.scrollIntoView({ block: "nearest" });
    }
    if (previewPath !== opener?.path) opener = undefined;
  });

  function activateItem(entry: FsEntryMeta, event: MouseEvent) {
    if (paneView.kind !== "ready") return;
    const action = pickAction(event, { tapOpens, again: anchor === entry.name });
    if (action === "range") {
      selectedNames = new Set(rangeKeys(filteredEntries.map((e) => e.name), anchor, entry.name));
      return;
    }
    anchor = entry.name;
    if (action === "toggle") { toggleItem(entry.name); return; }
    if (action === "select") { selectedNames = new Set([entry.name]); return; }
    if (entry.kind === "dir") {
      void ctrl?.openDir(joinFsPath(paneView.path, entry.name));
    } else {
      const path = joinFsPath(paneView.path, entry.name);
      opener = { path, button: event.currentTarget as HTMLButtonElement };
      onPreviewFile(path, entry);
    }
  }

  function parkSelected() {
    if (paneView.kind !== "ready" || visibleSelected.length === 0) return;
    const picked = filteredEntries.filter((e) => visibleSelected.includes(e.name));
    onParkEntries(paneView.path, picked);
    selectedNames = new Set();
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions, a11y_click_events_have_key_events -->
<section
  class="split-pane"
  class:is-active={active}
  aria-label="Secondary split pane"
  data-split-pane data-no-marquee
  data-drop-dir={paneView.kind === "ready" ? paneView.path : undefined}
  use:marqueeSelect={{ item: "[data-entry-row]", attr: "data-entry-row", handle: "[data-drag-handle]", selected: () => selectedNames, onSelect: (names) => { selectedNames = new Set(names); anchor = names.at(-1) ?? null; } }}
  onclick={onFocusPane}
>
  <header class="split-pane-head">
    <div class="split-pane-nav">
      <button type="button" class="finder-icon-btn" disabled={!canBack} aria-label="Split back" title="Back" onclick={() => stepHistory(-1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-chevron-left" /></svg>
      </button>
      <button type="button" class="finder-icon-btn" disabled={!canForward} aria-label="Split forward" title="Forward" onclick={() => stepHistory(1)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6" /></svg>
      </button>
      <button
        type="button"
        class="finder-icon-btn"
        disabled={paneView.kind !== "ready" || !paneView.parent}
        aria-label="Split parent folder"
        title="Parent folder"
        onclick={() => void ctrl?.goParent()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-arrowup" /></svg>
      </button>
      <strong class="split-pane-title" title={paneView.path}>{pathBaseName(paneView.path) || paneView.path}</strong>
    </div>
    <div class="split-pane-actions">
      <button type="button" class="compact-btn" onclick={() => { paneMode = paneMode === "list" ? "grid" : "list"; }}>
        {paneMode === "list" ? "Icons" : "List"}
      </button>
      {#if onToggleDirection}
        <button type="button" class="compact-btn" title="Switch horizontal or vertical split" onclick={onToggleDirection}>
          {splitDirection === "horizontal" ? "Stack" : "Side"}
        </button>
      {/if}
      <button type="button" class="compact-btn" onclick={() => void ctrl?.refresh()}>Refresh</button>
      <button type="button" class="compact-btn" aria-label="Close split pane" onclick={(event) => {
        event.currentTarget.closest<HTMLElement>(".files-shell")?.focus({ preventScroll: true });
        onClose();
      }}>Close</button>
    </div>
  </header>

  <div class="split-pane-subbar">
    <code class="split-pane-path" title={paneView.path}>{paneView.path}</code>
    <label class="sr-only" for={`${uid}-split-filter`}>Filter split pane</label>
    <input
      id={`${uid}-split-filter`}
      class="split-pane-filter"
      type="search"
      bind:value={filterText}
      placeholder="Filter split..."
    />
  </div>

  {#if paneView.kind === "ready" && (primarySelectedNames.length > 0 || visibleSelected.length > 0)}
    <div class="split-transfer-bar">
      {#if primarySelectedNames.length > 0 && paneView.path !== primaryPath}
        <button
          type="button"
          class="compact-btn primary"
          onclick={() => onTransferFromPrimary("move", paneView.path)}
        >
          Move {primarySelectedNames.length} here
        </button>
        <button
          type="button"
          class="compact-btn"
          onclick={() => onTransferFromPrimary("copy", paneView.path)}
        >
          Copy {primarySelectedNames.length} here
        </button>
      {/if}
      {#if visibleSelected.length > 0}
        {#if paneView.path !== primaryPath}
          <button
            type="button"
            class="compact-btn"
            onclick={() => onTransferToPrimary("move", paneView.path, visibleSelected)}
          >
            Move {visibleSelected.length} to primary
          </button>
          <button
            type="button"
            class="compact-btn"
            onclick={() => onTransferToPrimary("copy", paneView.path, visibleSelected)}
          >
            Copy {visibleSelected.length} to primary
          </button>
        {/if}
        <button type="button" class="compact-btn" onclick={parkSelected}>Park ({visibleSelected.length})</button>
      {/if}
    </div>
  {/if}

  {#if paneView.kind === "loading"}
    <p class="files-status" role="status">Loading split folder...</p>
  {:else if paneView.kind === "error"}
    <div class="feedback error" role="alert">
      <p>{paneView.message}</p>
      <button type="button" onclick={() => void ctrl?.refresh()}>Retry</button>
    </div>
  {:else if filteredEntries.length === 0}
    <p class="empty-msg">No matching entries in split pane.</p>
  {:else if paneMode === "grid"}
    <ul class="icon-grid split-icon-grid">
      {#each filteredEntries as entry (entry.name)}
        {@const visual = entryVisualFor(entry)}
        <li class="icon-cell" class:selected={selectedNames.has(entry.name)}
          draggable="true" data-entry-row={entry.name} data-entry-dir={paneView.path} data-entry-kind={entry.kind}
          data-drop-dir={entry.kind === "dir" ? joinFsPath(paneView.path, entry.name) : undefined}>
          <div class="icon-cell-top">
            <label class="file-selection">
              <input type="checkbox" class="entry-check" checked={selectedNames.has(entry.name)} aria-label={`Select ${entry.name} in split pane`} onchange={() => toggleItem(entry.name)} />
            </label>
          </div>
          <button type="button" class="icon-open" onclick={(e) => activateItem(entry, e)}>
            <span class="icon-stage" aria-hidden="true" data-drag-handle>
              {#if visual.kind === "folder"}
                <svg class="apple-folder-icon" viewBox="0 0 24 24"><use href="#g-folder-fill" /></svg>
              {:else if visual.kind === "image" || visual.kind === "audio" || visual.kind === "video"}
                <span class="apple-media-tile" style:background={visual.gradient}><svg viewBox="0 0 24 24"><use href="#g-photo" /></svg></span>
              {:else}
                <span class="apple-doc-sheet"><span class="apple-doc-fold"></span><span class="apple-doc-pill" style:background={visual.color}>{visual.badge || entryBadgeText(entry)}</span></span>
              {/if}
            </span>
            <span class="icon-label" data-drag-handle title={entry.name}>{entry.name}</span>
          </button>
        </li>
      {/each}
    </ul>
  {:else}
    <ul class="split-entry-list" class:has-selection={visibleSelected.length > 0}>
      {#each filteredEntries as entry (entry.name)}
        {@const visual = entryVisualFor(entry)}
        <li class="split-entry-row" class:selected={selectedNames.has(entry.name)}
          draggable="true" data-entry-row={entry.name} data-entry-dir={paneView.path} data-entry-kind={entry.kind}
          data-drop-dir={entry.kind === "dir" ? joinFsPath(paneView.path, entry.name) : undefined}>
          <label class="file-selection">
            <input
              type="checkbox"
              class="entry-check split-check"
              checked={selectedNames.has(entry.name)}
              aria-label={`Select ${entry.name} in split pane`}
              onchange={() => toggleItem(entry.name)}
            />
          </label>
          <button
            type="button"
            class="split-entry-btn"
            onclick={(e) => activateItem(entry, e)}
          >
            {#if visual.kind === "folder"}
              <svg class="folder-glyph" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
            {:else if visual.kind === "image" || visual.kind === "audio" || visual.kind === "video"}
              <span class="list-media-dot" style:background={visual.gradient} aria-hidden="true"></span>
            {:else}
              <span class="doc-card" aria-hidden="true"><span class="doc-card-ext" style:--badge-color={visual.color}>{visual.badge || entryBadgeText(entry)}</span></span>
            {/if}
            <span class="split-entry-name" data-drag-handle>{entry.name}</span>
            <span class="split-entry-size">{entry.kind === "dir" ? "-" : bytes(entry.size)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
