<script lang="ts">
  import { onMount } from "svelte";
  import { listDirectory, type FsList } from "../files/files-api.ts";
  import { classifyMediaKind } from "./media-api.ts";
  import { isPreviewable, joinPath } from "./media-siblings.ts";

  let { start, onOpen }: { start: string; onOpen: (path: string) => void } = $props();
  let listing = $state<FsList | null>(null);
  let error = $state("");
  let loading = $state(false);
  let requestedPath = $state("");
  let request: AbortController | undefined;
  const items = $derived(listing?.entries.filter(entry =>
    entry.kind === "dir" || isPreviewable(classifyMediaKind(entry.name))) ?? []);

  async function browse(path: string) {
    request?.abort();
    const controller = request = new AbortController();
    requestedPath = path;
    loading = true;
    error = "";
    try {
      const result = await listDirectory(path, controller.signal);
      if (!controller.signal.aborted) listing = result;
    } catch (cause) {
      if (!controller.signal.aborted) error = cause instanceof Error ? cause.message : "Could not open this folder.";
    } finally {
      if (!controller.signal.aborted) loading = false;
    }
  }
  onMount(() => { void browse(start); return () => request?.abort(); });
</script>

<div class="folder" role="region" aria-label="Browse host files" aria-busy={loading}>
  <div class="controls">
    <button type="button" disabled={!listing?.parent || loading} onclick={() => listing?.parent && browse(listing.parent)}>Up</button>
    <code>{listing?.path ?? start}</code>
    {#if !listing?.roots || listing.roots.length < 2}
      <button type="button" disabled={loading} onclick={() => browse("~")}>Home</button>
    {/if}
  </div>
  {#if listing && listing.roots && listing.roots.length > 1}
    <div class="controls">
      {#each listing.roots as root (root.path)}
        <button type="button" aria-pressed={root.path === listing.path} onclick={() => browse(root.path)}>{root.label}</button>
      {/each}
    </div>
  {/if}
  {#if error}<p role="alert" class="feedback error">{error}</p><button type="button" onclick={() => browse(requestedPath)}>Retry</button>{/if}
  {#if loading}
    <p role="status">Loading folder…</p>
  {:else if listing}
    <div class="items">
      {#each items as entry (entry.name)}
        {@const path = joinPath(listing.path, entry.name)}
        <button type="button" onclick={() => entry.kind === "dir" ? browse(path) : onOpen(path)}>
          <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
            {#if entry.kind === "dir"}<use href="#g-folder"/>
            {:else if classifyMediaKind(entry.name) === "image"}<use href="#g-photo"/>
            {:else}<path d="M5 2h9l5 5v15H5zM14 2v6h5M8 12h8m-8 4h6" stroke="currentColor" stroke-width="1.6" fill="none"/>{/if}
          </svg>
          {entry.name}<span>{entry.kind === "dir" ? "Folder" : classifyMediaKind(entry.name)}</span>
        </button>
      {:else}
        <p>No folders or previewable files here.</p>
      {/each}
    </div>
  {/if}
</div>

<style>
  .folder { background: var(--feature-panel); border-radius: var(--feature-panel-radius); padding: var(--feature-gap); overflow-wrap: anywhere; }
  .controls, .items button { display: flex; align-items: center; gap: var(--feature-gap); }
  .controls { flex-wrap: wrap; padding-block-end: var(--feature-gap); }
  code { flex: 1; min-width: 0; }
  .items { max-height: 60dvh; overflow: auto; }
  .items button { width: 100%; text-align: start; background: transparent; border: 0; border-radius: 0; border-top: var(--feature-rule); }
  .items button svg { flex: none; color: var(--feature-action); }
  .items button span { margin-inline-start: auto; }
  .items button:hover { background: var(--fill); }
  span { font-size: 0.8rem; color: var(--muted); text-transform: capitalize; }
</style>
