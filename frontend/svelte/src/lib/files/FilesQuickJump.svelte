<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import { searchFs, type FsHit } from "./files-ops-api.ts";
  import { rankQuickJumpCandidates, type QuickJumpCandidate } from "./files-shortcuts.ts";

  let {
    uid,
    currentPath,
    candidates,
    onJump,
    onClose,
  }: {
    uid: string;
    currentPath: string;
    candidates: readonly QuickJumpCandidate[];
    onJump: (path: string) => void;
    onClose: () => void;
  } = $props();

  let query = $state("");
  let activeIdx = $state(0);
  let searching = $state(false);
  let remoteHits = $state<FsHit[]>([]);
  let searchError = $state<string | null>(null);
  let inputEl = $state<HTMLInputElement | undefined>(undefined);
  let abortCtrl: AbortController | undefined;

  let combined = $derived.by(() => {
    const remoteCandidates: QuickJumpCandidate[] = remoteHits
      .filter((h) => h.kind === "dir")
      .map((h) => ({ label: h.name, path: h.path, source: "search" }));
    return rankQuickJumpCandidates(query, [...candidates, ...remoteCandidates], 12);
  });

  let directPath = $derived.by(() => {
    const trimmed = query.trim();
    if (trimmed.startsWith("/") || trimmed.startsWith("~")) return trimmed;
    return null;
  });

  $effect(() => {
    if (activeIdx >= combined.length) activeIdx = Math.max(0, combined.length - 1);
  });

  onMount(() => {
    inputEl?.focus();
  });

  onDestroy(() => {
    abortCtrl?.abort();
  });

  async function runHostSearch() {
    const clean = query.trim();
    if (!clean) return;
    abortCtrl?.abort();
    const ctrl = (abortCtrl = new AbortController());
    searching = true;
    searchError = null;
    try {
      const hits = await searchFs(clean, currentPath, ctrl.signal);
      if (ctrl.signal.aborted) return;
      remoteHits = hits;
    } catch {
      if (ctrl.signal.aborted) return;
      searchError = "Host search failed. Try a direct path or local match.";
    } finally {
      if (!ctrl.signal.aborted) searching = false;
    }
  }

  function handleKeydown(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (combined.length > 0) activeIdx = (activeIdx + 1) % combined.length;
      return;
    }
    if (event.key === "ArrowUp") {
      event.preventDefault();
      if (combined.length > 0) activeIdx = (activeIdx - 1 + combined.length) % combined.length;
      return;
    }
    if (event.key === "Enter") {
      event.preventDefault();
      if (directPath && combined.length === 0) {
        onJump(directPath);
      } else if (combined[activeIdx]) {
        onJump(combined[activeIdx].path);
      } else if (directPath) {
        onJump(directPath);
      }
    }
  }
</script>

<div class="quick-jump-panel" role="region" aria-label="Quick folder jump" data-quick-jump>
  <div class="quick-jump-bar">
    <label class="sr-only" for={`${uid}-quick-jump`}>Jump to folder</label>
    <input
      id={`${uid}-quick-jump`}
      bind:this={inputEl}
      type="search"
      bind:value={query}
      placeholder="Jump to folder, favorite, tab, or type /path..."
      autocomplete="off"
      onkeydown={handleKeydown}
    />
    <button
      type="button"
      class="compact-btn"
      disabled={searching || !query.trim()}
      onclick={() => void runHostSearch()}
    >
      {searching ? "Searching..." : "Search host"}
    </button>
    <button type="button" class="compact-btn" onclick={onClose}>Close</button>
  </div>

  {#if searchError}
    <p class="feedback error" role="alert">{searchError}</p>
  {/if}

  <ul class="quick-jump-list" role="listbox" aria-label="Matching folders">
    {#if directPath}
      <li>
        <button
          type="button"
          class="quick-jump-item"
          onclick={() => onJump(directPath)}
        >
          <span class="badge-chip">PATH</span>
          <span class="qj-label">Open {directPath}</span>
        </button>
      </li>
    {/if}
    {#each combined as item, idx (item.path)}
      <li>
        <button
          type="button"
          role="option"
          aria-selected={idx === activeIdx}
          class="quick-jump-item"
          class:active={idx === activeIdx}
          onclick={() => onJump(item.path)}
        >
          <span class="badge-chip">{item.source.toUpperCase()}</span>
          <span class="qj-label">{item.label}</span>
          <code class="qj-path">{item.path}</code>
        </button>
      </li>
    {/each}
    {#if combined.length === 0 && !directPath}
      <li class="qj-empty">No matching folders. Click Search host or type a full path.</li>
    {/if}
  </ul>
</div>
