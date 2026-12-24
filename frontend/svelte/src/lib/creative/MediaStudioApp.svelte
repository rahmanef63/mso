<script lang="ts">
  import { classifyMediaKind } from "../media/media-api.ts";
  import { fileDrop, openDropped } from "../shell/file-drag.ts";
  import "./MediaStudioApp.css";
  import { formatTimecode, moveItem } from "./creative-state.ts";
  import { downloadJsonFile, slugifyFilename } from "./reel-snapshot.ts";
  import {
    addTagToAsset, buildStudioManifest, computeQueueOffsets, createProjectAsset, duplicateStudioAsset,
    filterStudioAssets, parseDurationInput, removeTagFromAsset, summarizeStudioBatch,
    type StudioKindFilter, type StudioProjectAsset, type StudioViewMode,
  } from "./studio-model.ts";
  import StudioAssetBin from "./StudioAssetBin.svelte";
  import StudioInspector from "./StudioInspector.svelte";
  import StudioVpsBrowser from "./StudioVpsBrowser.svelte";

  const KIND_FILTERS: readonly { id: StudioKindFilter; label: string }[] = [
    { id: "all", label: "All" },
    { id: "image", label: "Image" },
    { id: "video", label: "Video" },
    { id: "audio", label: "Audio" },
  ];

  let projectTitle = $state("Untitled project");
  let assets = $state<StudioProjectAsset[]>([]);
  let selectedId = $state<string | null>(null);
  let kindFilter = $state<StudioKindFilter>("all");
  let searchQuery = $state("");
  let viewMode = $state<StudioViewMode>("grid");
  let showVpsBrowser = $state(true);
  let pathInput = $state("");
  let durationInput = $state<number | undefined>();
  let notice = $state<{ tone: "ok" | "error"; text: string } | null>(null);

  let summary = $derived(summarizeStudioBatch(assets));
  let offsets = $derived(computeQueueOffsets(assets));
  let filteredAssets = $derived(filterStudioAssets(assets, kindFilter, searchQuery));
  let selectedAsset = $derived(filteredAssets.find((a) => a.id === selectedId) ?? filteredAssets[0] ?? null);
  let selectedIndex = $derived(selectedAsset ? assets.findIndex((a) => a.id === selectedAsset.id) : -1);

  function revealAddedAsset() {
    kindFilter = "all";
    searchQuery = "";
    showVpsBrowser = false;
  }

  function addManualAsset(event: SubmitEvent) {
    event.preventDefault();
    const trimmed = pathInput.trim();
    if (!trimmed) {
      notice = { tone: "error", text: "Enter a host media path to add to the project." };
      return;
    }
    const parsed = parseDurationInput(durationInput);
    try {
      const created = createProjectAsset(trimmed, parsed);
      assets = [...assets, created];
      selectedId = created.id;
      pathInput = "";
      revealAddedAsset();
      notice = { tone: "ok", text: `Added "${created.label}" to queue.` };
    } catch (err) {
      notice = { tone: "error", text: err instanceof Error ? err.message : "Could not add media asset." };
    }
  }

  function addFromVps(filePath: string, durationSec: number | undefined, sizeBytes?: number) {
    try {
      const created = createProjectAsset(filePath, durationSec, sizeBytes);
      assets = [...assets, created];
      selectedId = created.id;
      revealAddedAsset();
      notice = { tone: "ok", text: `Imported "${created.label}" from VPS.` };
    } catch (err) {
      notice = { tone: "error", text: err instanceof Error ? err.message : "Could not import file." };
    }
  }

  function addBatchFromVps(items: { path: string; sizeBytes?: number }[]) {
    const added: StudioProjectAsset[] = [];
    for (const item of items) {
      try { added.push(createProjectAsset(item.path, undefined, item.sizeBytes)); } catch { /* skip invalid */ }
    }
    if (added.length === 0) return;
    assets = [...assets, ...added];
    selectedId = added[0]!.id;
    revealAddedAsset();
    notice = { tone: "ok", text: `Imported ${added.length} media assets from VPS folder.` };
  }

  function reorderAsset(index: number, delta: number) {
    assets = moveItem(assets, index, delta);
  }

  function duplicateAsset(id: string) {
    const idx = assets.findIndex((a) => a.id === id);
    if (idx < 0) return;
    const copy = duplicateStudioAsset(assets[idx]!);
    const next = [...assets];
    next.splice(idx + 1, 0, copy);
    assets = next;
    selectedId = copy.id;
    searchQuery = "";
  }

  function removeAsset(id: string) {
    const next = assets.filter((a) => a.id !== id);
    assets = next;
    if (selectedId === id) selectedId = next[0]?.id ?? null;
  }

  function patchAsset(id: string, updater: (asset: StudioProjectAsset) => StudioProjectAsset) {
    assets = assets.map((a) => (a.id === id ? updater(a) : a));
  }

  function exportManifest() {
    const filename = `${slugifyFilename(projectTitle, "media-studio")}-manifest.json`;
    const ok = downloadJsonFile(filename, buildStudioManifest(projectTitle, assets));
    notice = ok
      ? { tone: "ok", text: `Exported ${filename}.` }
      : { tone: "error", text: "Manifest export is unavailable in this environment." };
  }
</script>

<section class="studio-root" aria-labelledby="media-studio-title"
  use:fileDrop={openDropped((paths) => addBatchFromVps(paths.map((path) => ({ path }))), (name) => ["image", "video", "audio"].includes(classifyMediaKind(name)))}>
  <header class="feature-header">
    <div class="title-wrap">
      <h2 id="media-studio-title" class="sr-only">Media Studio</h2>
      <input type="text" class="project-title" aria-label="Studio project title" bind:value={projectTitle} />
      {#if assets.length}
      <div class="summary-badges" aria-label="Batch duration summary">
        <span>{summary.totalCount} {summary.totalCount === 1 ? "asset" : "assets"} · {formatTimecode(summary.totalDurationSec)}</span>
      </div>
      {/if}
    </div>
    <button type="button" class="primary" disabled={!assets.length} onclick={exportManifest}>Export JSON</button>
  </header>

  <div class="tabs studio-tabs" role="group" aria-label="Media Studio view">
    <button type="button" aria-pressed={!showVpsBrowser} onclick={() => { showVpsBrowser = false; }}>Assets</button>
    <button type="button" aria-pressed={showVpsBrowser} onclick={() => { showVpsBrowser = true; }}>Add from host</button>
  </div>

  {#if notice}
    <p class="feedback {notice.tone}" role="status">{notice.text}</p>
  {/if}

  <div class="studio-source" hidden={!showVpsBrowser}>
    <StudioVpsBrowser active={showVpsBrowser} onAddFile={addFromVps} onAddBatch={addBatchFromVps} />
    <form class="studio-form" onsubmit={addManualAsset}>
      <div class="field grow">
        <label for="studio-path">Host media path</label>
        <input id="studio-path" type="text" bind:value={pathInput} placeholder="~/video/clip.mp4" autocomplete="off" />
      </div>
      <div class="field dur-field">
        <label for="studio-duration">Duration (s)</label>
        <input id="studio-duration" type="number" min="0" max="3600" bind:value={durationInput} placeholder="Default" />
      </div>
      <button type="submit" disabled={!pathInput.trim()}>Add by path</button>
    </form>
  </div>

  {#if !showVpsBrowser && assets.length}
  <div class="filter-bar">
    <div class="kind-tabs filter-chips" role="group" aria-label="Filter by media kind">
      {#each KIND_FILTERS as f (f.id)}
        <button type="button" class:active={kindFilter === f.id} aria-pressed={kindFilter === f.id} onclick={() => { kindFilter = f.id; }}>
          {f.label} {f.id === "all" ? summary.totalCount : summary.counts[f.id]}
        </button>
      {/each}
    </div>
    <input type="search" class="search-box" bind:value={searchQuery} placeholder="Filter by name, tag, or note" aria-label="Filter assets" />
    <div class="view-toggle tabs" role="group" aria-label="Asset layout">
      <button type="button" class:active={viewMode === "grid"} aria-pressed={viewMode === "grid"} onclick={() => { viewMode = "grid"; }}>Grid</button>
      <button type="button" class:active={viewMode === "list"} aria-pressed={viewMode === "list"} onclick={() => { viewMode = "list"; }}>List</button>
    </div>
  </div>

  {#if !filteredAssets.length}
    <button class="reset" type="button" onclick={() => { kindFilter = "all"; searchQuery = ""; }}>Clear filters</button>
  {/if}
  <div class="studio-workspace">
    <StudioAssetBin allAssets={assets} {filteredAssets} selectedId={selectedAsset?.id ?? null} {viewMode} onSelect={(id) => { selectedId = id; }} />
    {#if selectedAsset}
    <StudioInspector
      asset={selectedAsset}
      queueIndex={selectedIndex}
      queueLength={assets.length}
      offset={selectedAsset ? (offsets.get(selectedAsset.id) ?? null) : null}
      onUpdateDuration={(id, durationSec) => patchAsset(id, (a) => ({ ...a, durationSec }))}
      onUpdateNotes={(id, notes) => patchAsset(id, (a) => ({ ...a, notes }))}
      onAddTag={(id, rawTag) => patchAsset(id, (a) => addTagToAsset(a, rawTag))}
      onRemoveTag={(id, tag) => patchAsset(id, (a) => removeTagFromAsset(a, tag))}
      onReorder={reorderAsset}
      onDuplicate={duplicateAsset}
      onRemove={removeAsset}
    />
    {/if}
  </div>
  {:else if !showVpsBrowser}
    <p class="empty-project">The library is empty. <button type="button" onclick={() => { showVpsBrowser = true; }}>Add media</button></p>
  {/if}
</section>
