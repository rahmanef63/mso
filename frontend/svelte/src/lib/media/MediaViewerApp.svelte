<script lang="ts">
  import { fileDrop, openDropped } from "../shell/file-drag.ts";
  import { onMount } from "svelte";
  import { buildThumbnailUrl } from "../files/files-extended-api.ts";
  import { classifyMediaKind, mediaDownloadHref, resolveRawMediaUrl, type MediaKind } from "./media-api.ts";
  import { clampZoom, fileNameOf, ZOOM_STEP } from "./media-format.ts";
  import { parentDirectory, readMediaSiblings, siblingIndex, stepSibling, type MediaSibling } from "./media-siblings.ts";
  import { mediaPageDelta } from "./media-keys.ts";
  import MediaStage from "./MediaStage.svelte";
  import MediaToolbar from "./MediaToolbar.svelte";
  import MediaInspector from "./MediaInspector.svelte";
  import MediaFolder from "./MediaFolder.svelte";

  let { initialPath = "" }: { initialPath?: string } = $props();

  let pathInput = $state("");
  let browsing = $state(false);
  let activePath = $state("");
  let loadError = $state<string | null>(null);
  let mediaError = $state<string | null>(null);
  let zoom = $state(1);
  let rotation = $state(0);
  let showInspector = $state(false);
  let siblings = $state<MediaSibling[]>([]);
  let dimensions = $state<{ width: number; height: number } | null>(null);
  let lastInitial = "";
  let siblingController: AbortController | undefined;
  let generation = 0;
  let previewAttempt = $state(0);
  let viewerEl: HTMLElement | undefined;

  let mediaKind = $derived<MediaKind>(activePath ? classifyMediaKind(activePath) : "unsupported");
  let mediaUrl = $derived.by<string | null>(() => {
    if (!activePath) return null;
    if (mediaKind !== "image" && mediaKind !== "audio" && mediaKind !== "video" && mediaKind !== "pdf") return null;
    try {
      return resolveRawMediaUrl(activePath);
    } catch {
      return null;
    }
  });
  let parentDir = $derived(activePath ? parentDirectory(activePath) : "");
  let downloadHref = $derived(activePath ? mediaDownloadHref(activePath) : null);
  let currentIndex = $derived(activePath ? siblingIndex(siblings, activePath, fileNameOf(activePath)) : -1);
  let hasSiblings = $derived(siblings.length > 1 && currentIndex >= 0);
  let filmstrip = $state<HTMLElement>();

  $effect(() => {
    if (currentIndex < 0 || !filmstrip) return;
    const current = filmstrip.querySelector<HTMLElement>('[aria-current="true"]');
    if (!current) return;
    const left = current.offsetLeft - filmstrip.scrollLeft;
    if (left < 0) filmstrip.scrollLeft = current.offsetLeft;
    else if (left + current.offsetWidth > filmstrip.clientWidth) {
      filmstrip.scrollLeft = current.offsetLeft + current.offsetWidth - filmstrip.clientWidth;
    }
  });

  function thumbnail(item: MediaSibling): string | null {
    if (item.kind !== "image") return null;
    try { return buildThumbnailUrl(item.path, 192); } catch { return null; }
  }

  async function loadSiblings(path: string) {
    const run = ++generation;
    siblingController?.abort();
    const ctrl = (siblingController = new AbortController());
    siblings = [];
    if (!path) return;
    try {
      const items = await readMediaSiblings(path, ctrl.signal);
      if (run === generation && !ctrl.signal.aborted) siblings = items;
    } catch {
      if (run === generation && !ctrl.signal.aborted) siblings = [];
    }
  }

  function resetView() {
    zoom = 1;
    rotation = 0;
  }

  function openPath(path: string) {
    const trimmed = path.trim();
    if (!trimmed) {
      loadError = "Enter a file path to preview.";
      return;
    }
    loadError = null;
    mediaError = null;
    dimensions = null;
    resetView();
    browsing = false;
    previewAttempt++;
    pathInput = activePath = trimmed;
    void loadSiblings(trimmed);
  }

  function submitPath(event: SubmitEvent) {
    event.preventDefault();
    openPath(pathInput);
  }

  function step(delta: number) {
    const next = stepSibling(siblings, activePath, fileNameOf(activePath), delta);
    if (!next) return;
    selectSibling(next.path);
  }

  function selectSibling(path: string) {
    browsing = false;
    loadError = mediaError = dimensions = null;
    resetView();
    pathInput = activePath = path;
  }

  function onKeydown(event: KeyboardEvent) {
    if (browsing || !hasSiblings) return;
    const target = event.target as HTMLElement | null;
    const frame = viewerEl?.closest<HTMLElement>(".win-frame") ?? null;
    const delta = mediaPageDelta({
      key: event.key,
      modified: event.metaKey || event.ctrlKey || event.altKey,
      targetTag: target?.tagName,
      targetEditable: target?.isContentEditable === true,
      frameFocused: frame?.dataset.focused,
    });
    if (delta === 0) return;
    // v1 swallowed the arrows through useFocusedHotkey's default preventDefault;
    // without this the browser also scrolls the stage on the same keypress.
    event.preventDefault();
    step(delta);
  }

  $effect(() => {
    const next = initialPath.trim();
    if (next && next !== lastInitial) {
      lastInitial = next;
      pathInput = next;
      openPath(next);
    }
  });

  onMount(() => {
    return () => { generation++; siblingController?.abort(); };
  });
</script>

<svelte:window onkeydown={onKeydown} />

<section bind:this={viewerEl} aria-label="Media Viewer" data-media-kind={activePath ? mediaKind : "idle"}
  use:fileDrop={openDropped((paths) => openPath(paths[0]))}>
  <form class="mv-bar" onsubmit={submitPath}>
    <div class="field mv-input">
      <label class="sr-only" for="media-path-input">File path</label>
      <input id="media-path-input" type="text" bind:value={pathInput} placeholder="Enter a file path" autocomplete="off" />
    </div>
    <button type="submit" class:primary={!!pathInput.trim()} disabled={!pathInput.trim()}>Open</button>
    {#if activePath}<button type="button" aria-expanded={browsing} onclick={() => browsing = !browsing}>{browsing ? "Close browser" : "Browse"}</button>{/if}
  </form>
  {#if browsing || !activePath}<MediaFolder start={parentDir || "~"} onOpen={openPath} />{/if}
  {#if loadError}<p class="feedback error" role="alert">{loadError}</p>{/if}
  {#if activePath}
  <header class="feature-header mv-header">
    <div class="mv-title-group">
      <strong title={activePath}>{fileNameOf(activePath)}</strong>
      {#if hasSiblings}<span>{currentIndex + 1} of {siblings.length}</span>{/if}
    </div>
      <MediaToolbar
        {zoom} {rotation} {mediaKind} {hasSiblings}
        inspectorOpen={showInspector}
        {downloadHref}
        onZoomOut={() => { zoom = clampZoom(zoom - ZOOM_STEP); }}
        onZoomIn={() => { zoom = clampZoom(zoom + ZOOM_STEP); }}
        onReset={resetView}
        onRotate={() => { rotation = (rotation + 90) % 360; }}
        onPrev={() => step(-1)}
        onNext={() => step(1)}
        onToggleInspector={() => { showInspector = !showInspector; }}
      />
  </header>
  {#if mediaError}
    <div class="mv-error">
      <p class="feedback error" role="alert">{mediaError}</p>
      <button type="button" onclick={() => openPath(activePath)}>Retry preview</button>
    </div>
  {/if}

  <div class="mv-layout" class:with-inspector={showInspector}>
    <div class="mv-stage-wrap">
      <div class="mv-stage" role="region" aria-label="Media preview" aria-live="polite" data-kind={activePath ? mediaKind : "idle"}>
        {#key `${previewAttempt}:${activePath}`}
          <MediaStage
            path={activePath} {mediaKind} {mediaUrl} {zoom} {rotation}
            onDimensions={(size) => { dimensions = size; }}
            onError={(message) => { mediaError = message; }}
          />
        {/key}
      </div>

      {#if hasSiblings}
        <div class="mv-filmstrip" bind:this={filmstrip} role="group" aria-label={`Files in ${parentDir}`}>
          {#each siblings as item, index (item.path)}
            {@const thumb = thumbnail(item)}
            <button type="button" class="mv-frame" class:current={index === currentIndex}
              aria-current={index === currentIndex ? "true" : undefined} title={item.path}
              onclick={() => selectSibling(item.path)}>
              {#if thumb}
                <img src={thumb} alt="" loading="lazy" />
              {:else}
                <span class="mv-frame-kind">{item.kind}</span>
              {/if}
              <span class="mv-frame-name">{item.name}</span>
            </button>
          {/each}
        </div>
      {/if}
    </div>

    {#if showInspector}
      <MediaInspector path={activePath} kind={mediaKind} {dimensions} folderCount={siblings.length}
        onClose={() => { showInspector = false; }} />
    {/if}
  </div>
  {/if}
</section>

<style>
  .mv-header { flex-wrap: wrap; gap: 0.5rem; }
  .mv-error { display: flex; flex-wrap: wrap; align-items: center; gap: var(--feature-gap); margin-block-end: var(--feature-gap); }
  .mv-input input { width: 100%; min-width: 0; }
  @container feature (width < 30rem) {
    .mv-bar:has(button[aria-expanded]) .mv-input { flex-basis: 100%; }
    .mv-bar:has(button[aria-expanded]) button { flex: 1; }
  }
  .mv-title-group { display: flex; align-items: center; gap: 0.5rem; min-width: 0; }
  .mv-title-group strong { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mv-title-group span { color: var(--muted); flex: none; }
  .mv-bar { display: flex; align-items: flex-end; gap: 0.625rem; flex-wrap: wrap; margin-block-end: var(--feature-gap); }
  .mv-input { flex: 1 1 10rem; min-width: 0; }
  .mv-layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: var(--feature-gap, 0.75rem); min-width: 0; }
  .mv-layout.with-inspector { grid-template-columns: minmax(0, 1fr) minmax(13rem, 17rem); }
  .mv-stage-wrap { display: grid; grid-template-columns: minmax(0, 1fr); gap: 0.625rem; min-width: 0; }
  .mv-stage {
    display: grid; place-items: center; padding: 1rem; min-height: 10rem;
    border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.5rem); background: var(--feature-panel, var(--surface)); overflow: auto;
  }
  .mv-stage[data-kind="image"] { background: repeating-conic-gradient(var(--border) 0 25%, transparent 0 50%) 0 0 / 24px 24px; }
  .mv-stage[data-kind="video"], .mv-stage[data-kind="audio"] { place-items: stretch; }
  .mv-filmstrip { position: relative; display: flex; gap: 0.375rem; overflow-x: auto; padding: 0.25rem; }
  .mv-frame {
    display: grid; gap: 0.25rem; flex: 0 0 6.5rem; grid-template-rows: 3.25rem auto;
    min-width: 0; padding: 0.25rem;
    text-align: left; background: var(--surface); border-radius: var(--ui-control-radius);
  }
  .mv-frame.current { border-color: var(--feature-action); background: var(--panel); }
  .mv-frame img { width: 100%; height: 100%; object-fit: cover; border-radius: var(--ui-control-radius); background: var(--panel-solid); }
  .mv-frame-kind { display: grid; place-items: center; font-size: 0.75rem; color: var(--muted); background: var(--panel-solid); }
  .mv-frame-name { font-size: 0.75rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  @container feature (max-width: 720px) {
    .mv-layout.with-inspector { grid-template-columns: minmax(0, 1fr); }
  }
  @container feature (max-width: 640px) {
    /* The stage tracks the phone width and never becomes a vertical scroll trap; the
       page (or the phone window body) keeps owning vertical scrolling. */
    .mv-stage { max-width: 100%; min-width: 0; max-height: none; }
  }
</style>
