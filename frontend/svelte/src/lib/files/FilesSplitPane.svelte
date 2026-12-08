<script lang="ts">
  import { onMount } from "svelte";
  import { bytes } from "../format.ts";
  import { createFilesController, joinFsPath, type FilesState } from "./files-controller.ts";
  import type { FsEntryMeta } from "./files-api.ts";
  import { entryBadgeText, filterAndSortEntries } from "./files-meta.ts";
  import { pathBaseName } from "./files-path-utils.ts";

  let {
    uid,
    initialPath,
    primaryPath,
    primarySelectedNames,
    active = false,
    refreshSignal = 0,
    onFocusPane,
    onPathChange,
    onTransferFromPrimary,
    onTransferToPrimary,
    onParkEntries,
    onPreviewFile,
    onClose,
  }: {
    uid: string;
    initialPath: string;
    primaryPath: string;
    primarySelectedNames: readonly string[];
    active?: boolean;
    refreshSignal?: number;
    onFocusPane: () => void;
    onPathChange: (path: string) => void;
    onTransferFromPrimary: (mode: "copy" | "move", destDir: string) => void;
    onTransferToPrimary: (mode: "copy" | "move", fromDir: string, names: string[]) => void;
    onParkEntries: (dirPath: string, entries: FsEntryMeta[]) => void;
    onPreviewFile: (fullPath: string) => void;
    onClose: () => void;
  } = $props();

  let paneView = $state<FilesState>({ kind: "loading", path: "~" });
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

  function activateItem(entry: FsEntryMeta) {
    if (paneView.kind !== "ready") return;
    if (entry.kind === "dir") {
      void ctrl?.openDir(joinFsPath(paneView.path, entry.name));
    } else {
      onPreviewFile(joinFsPath(paneView.path, entry.name));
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
  data-split-pane
  onclick={onFocusPane}
>
  <header class="split-pane-head">
    <div class="split-pane-nav">
      <button type="button" class="compact-btn" disabled={!canBack} aria-label="Split back" onclick={() => stepHistory(-1)}>
        Back
      </button>
      <button type="button" class="compact-btn" disabled={!canForward} aria-label="Split forward" onclick={() => stepHistory(1)}>
        Fwd
      </button>
      <button
        type="button"
        class="compact-btn"
        disabled={paneView.kind !== "ready" || !paneView.parent}
        aria-label="Split parent folder"
        onclick={() => void ctrl?.goParent()}
      >
        Up
      </button>
      <strong class="split-pane-title" title={paneView.path}>{pathBaseName(paneView.path) || paneView.path}</strong>
    </div>
    <div class="split-pane-actions">
      <button type="button" class="compact-btn" onclick={() => void ctrl?.refresh()}>Refresh</button>
      <button type="button" class="compact-btn" aria-label="Close split pane" onclick={onClose}>Close</button>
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
            Move {visibleSelected.length} to left
          </button>
          <button
            type="button"
            class="compact-btn"
            onclick={() => onTransferToPrimary("copy", paneView.path, visibleSelected)}
          >
            Copy {visibleSelected.length} to left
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
  {:else}
    <ul class="split-entry-list">
      {#each filteredEntries as entry (entry.name)}
        <li class="split-entry-row" class:selected={selectedNames.has(entry.name)}>
          <input
            type="checkbox"
            checked={selectedNames.has(entry.name)}
            aria-label={`Select ${entry.name} in split pane`}
            onchange={() => toggleItem(entry.name)}
          />
          <button
            type="button"
            class="split-entry-btn"
            onclick={() => activateItem(entry)}
          >
            <span class="badge-chip">{entryBadgeText(entry)}</span>
            <span class="split-entry-name">{entry.name}</span>
            <span class="split-entry-size">{entry.kind === "dir" ? "" : bytes(entry.size)}</span>
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
