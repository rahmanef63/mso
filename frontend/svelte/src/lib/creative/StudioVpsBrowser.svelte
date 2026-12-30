<script lang="ts">
  import { onMount } from "svelte";
  import { listDirectory, type FsEntry, type FsList } from "../files/files-api.ts";
  import { buildThumbnailUrl } from "../files/files-extended-api.ts";
  import { resolveRawMediaUrl } from "../media/media-api.ts";
  import { formatBytesCompact, isImportableMediaFile, joinHostPath, parseDurationInput } from "./studio-model.ts";

  type Props = {
    active: boolean;
    onAddFile: (path: string, durationSec: number | undefined, sizeBytes?: number) => void;
    onAddBatch: (files: { path: string; sizeBytes?: number }[]) => void;
  };

  let { active, onAddFile, onAddBatch }: Props = $props();

  let currentPath = $state("~");
  let listing = $state<FsList | null>(null);
  let loading = $state(false);
  let error = $state<string | null>(null);
  let requestedPath = "~";
  let selectedName = $state<string | null>(null);
  let duration = $state<number | undefined>();
  let previewError = $state(false);
  let abortCtrl: AbortController | null = null;

  let visibleDirs = $derived((listing?.entries ?? []).filter((e) => e.kind === "dir"));
  let mediaFiles = $derived(
    (listing?.entries ?? [])
      .filter((e) => e.kind === "file")
      .map((e) => ({ entry: e, kind: isImportableMediaFile(e.name, e.mime) }))
      .filter((item) => item.kind !== null),
  );
  let selected = $derived(mediaFiles.find((item) => item.entry.name === selectedName));
  let selectedPath = $derived(selected ? joinHostPath(currentPath, selected.entry.name) : null);
  let previewUrl = $derived(selectedPath ? safeMediaUrl(selectedPath) : null);

  async function loadFolder(targetPath: string) {
    abortCtrl?.abort();
    const request = abortCtrl = new AbortController();
    requestedPath = targetPath;
    loading = true;
    error = null;
    try {
      const data = await listDirectory(targetPath, request.signal);
      if (request.signal.aborted) return;
      if (currentPath !== data.path) selectedName = null;
      listing = data;
      currentPath = data.path;
    } catch (err) {
      if (!request.signal.aborted) {
        error = err instanceof Error ? err.message : "Could not list host directory.";
      }
    } finally {
      if (!request.signal.aborted) loading = false;
    }
  }

  onMount(() => {
    void loadFolder("~");
    return () => abortCtrl?.abort();
  });

  function importAllMedia() {
    if (!listing || mediaFiles.length === 0) return;
    onAddBatch(
      mediaFiles.map((item) => ({
        path: joinHostPath(listing!.path, item.entry.name),
        sizeBytes: item.entry.size,
      })),
    );
  }

  function safeMediaUrl(filePath: string): string | null {
    try { return resolveRawMediaUrl(filePath); } catch { return null; }
  }

  function thumbnail(filePath: string): string | null {
    try { return buildThumbnailUrl(filePath, 96); } catch { return null; }
  }

  function select(entry: FsEntry) {
    if (selectedName === entry.name) return;
    selectedName = entry.name;
    duration = undefined;
    previewError = false;
  }

  function addSelected(event: SubmitEvent) {
    event.preventDefault();
    if (selectedPath && selected && !loading) {
      onAddFile(selectedPath, parseDurationInput(duration), selected.entry.size);
    }
  }
</script>

<div class="import-layout">
<div class="vps-browser" role="region" aria-label="Host files" aria-busy={loading}>
  <div class="browser-top">
    <h3>Host files</h3>
    <div class="nav-row">
      <button type="button" disabled={!listing?.parent || loading} onclick={() => listing?.parent && loadFolder(listing.parent)}>
        Up
      </button>
      <code class="path-crumb" title={currentPath}>{currentPath}</code>
      <button type="button" disabled={loading} onclick={() => loadFolder(error ? requestedPath : currentPath)}>
        {loading ? "Loading..." : error ? "Retry" : "Refresh"}
      </button>
      {#if mediaFiles.length > 1}<button type="button" class="primary" disabled={loading} onclick={importAllMedia}>
        Import all ({mediaFiles.length})
      </button>{/if}
    </div>

    {#if listing?.roots && listing.roots.length > 0}
      <div class="roots-row">
        {#each listing.roots as root (root.path)}
          <button type="button" class="root-chip" aria-pressed={currentPath === root.path} onclick={() => loadFolder(root.path)}>{root.label}</button>
        {/each}
      </div>
    {/if}
  </div>

  {#if error}
    <p class="feedback error" role="alert">{error}</p>
  {/if}

  <div class="browser-list" inert={loading}>
    {#each visibleDirs as dir (dir.name)}
      <button
        type="button"
        class="dir-row"
        onclick={() => loadFolder(joinHostPath(currentPath, dir.name))}
      >
        <svg width="18" height="18" aria-hidden="true"><use href="#g-folder"/></svg>
        <span class="entry-name">{dir.name}</span>
      </button>
    {/each}

    {#each mediaFiles as item (item.entry.name)}
      {@const fullPath = joinHostPath(currentPath, item.entry.name)}
      {@const thumb = item.kind === "image" ? thumbnail(fullPath) : null}
      <button type="button" class="media-row" aria-pressed={selectedName === item.entry.name} onclick={() => select(item.entry)}>
        <span class="media-thumb">
          {#if thumb}
            <img src={thumb} alt="" loading="lazy" />
          {:else}
            <span class="kind-pill">{(item.kind ?? "file").toUpperCase()}</span>
          {/if}
        </span>
        <span class="media-meta">
          <span class="entry-name">{item.entry.name}</span>
          <small>{item.kind} · {formatBytesCompact(item.entry.size)}</small>
        </span>
      </button>
    {/each}

    {#if !loading && !error && visibleDirs.length === 0 && mediaFiles.length === 0}
      <p class="empty-msg">No folders or image/video/audio files in this directory.</p>
    {/if}
  </div>
</div>

{#if active}
  <form class="import-detail" onsubmit={addSelected}>
    {#if selected}
      <h3>Add {selected.entry.name}</h3>
      {#key selectedPath}
        {#if previewUrl && !previewError}
          <div class="preview-well">
            {#if selected.kind === "image"}
              <img src={previewUrl} alt={selected.entry.name} onerror={() => { previewError = true; }} />
            {:else if selected.kind === "video"}
              <!-- svelte-ignore a11y_media_has_caption -->
              <video src={previewUrl} controls playsinline preload="metadata" onerror={() => { previewError = true; }}></video>
            {:else if selected.kind === "audio"}
              <audio src={previewUrl} controls preload="metadata" onerror={() => { previewError = true; }}></audio>
            {/if}
          </div>
        {:else}
          <p class="feedback error" role="status">Preview unavailable. Check the file format and permissions.</p>
        {/if}
      {/key}
      <label class="field">
        <span>Duration (s)</span>
        <input type="number" min="0" max="3600" bind:value={duration} placeholder="Default" />
      </label>
      <button type="submit" class="primary" disabled={loading}>Add to library</button>
    {:else}
      <h3>Import preview</h3>
      <p class="empty-msg">Select a media file to preview it and set its duration.</p>
    {/if}
  </form>
{/if}
</div>

<style>
  .import-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--feature-gap); align-items: start; }
  @container feature (min-width: 45rem) {
    .import-layout { grid-template-columns: minmax(0, 1.15fr) minmax(0, 1fr); }
  }
  .import-detail {
    display: grid; justify-items: start; gap: var(--feature-gap); min-width: 0;
    padding: 0.75rem; background: var(--feature-panel); border-radius: var(--feature-panel-radius);
  }
  .import-detail h3, .browser-top h3 { margin: 0; overflow-wrap: anywhere; }
  .preview-well { display: grid; place-items: center; width: 100%; min-width: 0; background: var(--panel-solid); }
  .preview-well :is(img, video, audio) { width: 100%; max-height: 15rem; object-fit: contain; }
  .vps-browser { display: grid; gap: 0.625rem; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); background: var(--surface); min-width: 0; }
  .browser-top { display: grid; gap: 0.5rem; }
  .nav-row, .roots-row { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; min-width: 0; }
  .path-crumb {
    flex: 1 1 10rem; min-width: 0; padding: 0.35rem 0.5rem; border: 1px solid var(--border); border-radius: var(--ui-control-radius);
    background: var(--panel-solid); font-family: var(--font-mono); font-size: 0.78rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
  }
  .root-chip { min-height: var(--ui-control-height); padding: 0.2rem 0.55rem; font-size: var(--feature-command-type); }
  .browser-list { display: grid; gap: 0.375rem; max-height: 15rem; overflow-y: auto; }
  .dir-row, .media-row {
    display: flex; align-items: center; gap: 0.5rem; padding: 0.4rem 0.55rem;
    border: 1px solid var(--border); border-radius: var(--ui-control-radius); background: var(--panel-solid); text-align: left;
  }
  .media-row[aria-pressed="true"] { border-color: var(--feature-action); background: var(--fill2); }
  .media-thumb {
    width: 2.5rem; height: 2.5rem; flex-shrink: 0; display: grid; place-items: center;
    overflow: hidden; border-radius: var(--ui-control-radius); border: 1px solid var(--border); background: var(--surface);
  }
  .media-thumb img { width: 100%; height: 100%; object-fit: cover; }
  .media-meta { flex: 1 1 auto; min-width: 0; display: grid; }
  .entry-name { font-size: 0.84rem; font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .media-meta small { font-size: 0.74rem; color: var(--muted); }
  .kind-pill { font-family: var(--font-mono); font-size: 0.65rem; font-weight: 700; color: var(--muted); }
  .empty-msg { margin: 0; font-size: 0.84rem; color: var(--muted); }
</style>
