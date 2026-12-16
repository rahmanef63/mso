<script lang="ts">
  import type { Component } from "svelte";
  import { isTextualKind, resolveRawMediaUrl, type MediaKind } from "./media-api.ts";
  import { fileNameOf } from "./media-format.ts";
  import { shouldAutoUniversalPreview } from "./universal-preview-formats.ts";
  import MediaPlayback from "./MediaPlayback.svelte";
  import MediaText from "./MediaText.svelte";

  type UniversalPreviewComp = Component<{ path: string; rawSourceUrl?: string }>;

  let {
    path, mediaKind, mediaUrl, zoom, rotation, onDimensions, onError,
  }: {
    path: string;
    mediaKind: MediaKind;
    mediaUrl: string | null;
    zoom: number;
    rotation: number;
    onDimensions: (size: { width: number; height: number }) => void;
    onError: (message: string) => void;
  } = $props();

  let UniversalViewer = $state<UniversalPreviewComp | null>(null);
  let universalToggle = $state<{ path: string; enabled: boolean } | null>(null);
  let ext = $derived.by(() => {
    const name = fileNameOf(path);
    const dot = name.lastIndexOf(".");
    return dot > 0 ? name.slice(dot + 1).toLowerCase() : "bin";
  });
  let downloadHref = $derived.by<string | null>(() => {
    if (mediaUrl) return mediaUrl;
    if (!path) return null;
    try {
      return resolveRawMediaUrl(path);
    } catch {
      return null;
    }
  });
  let isArtCraftFormat = $derived(shouldAutoUniversalPreview(path));
  let showUniversal = $derived.by(() => {
    if (universalToggle && universalToggle.path === path) return universalToggle.enabled;
    return mediaKind === "unsupported" && isArtCraftFormat;
  });

  $effect(() => {
    if (!showUniversal || UniversalViewer) return;
    let active = true;
    void import("./UniversalPreview.svelte").then((mod) => {
      if (active) UniversalViewer = mod.default;
    });
    return () => { active = false; };
  });
</script>

{#if showUniversal}
  <div class="mv-universal-wrap">
    {#if mediaKind !== "unsupported"}
      <div class="mv-universal-bar">
        <button type="button" class="mv-toggle-btn" onclick={() => { universalToggle = { path, enabled: false }; }}>
          Back to native view
        </button>
      </div>
    {/if}
    {#if UniversalViewer}
      <UniversalViewer {path} rawSourceUrl={downloadHref ?? undefined} />
    {:else}
      <p class="mv-caption" role="status">Loading Universal Preview...</p>
    {/if}
  </div>
{:else if mediaKind === "image" && mediaUrl}
  <figure class="mv-figure">
    <img
      src={mediaUrl}
      alt={fileNameOf(path)}
      style={`transform: scale(${zoom}) rotate(${rotation}deg);`}
      onload={(event) => {
        const img = event.currentTarget as HTMLImageElement;
        if (img.naturalWidth > 0) onDimensions({ width: img.naturalWidth, height: img.naturalHeight });
      }}
      onerror={() => onError("Could not load image. Check the path and file permissions.")}
    />
    <figcaption><code>{path}</code></figcaption>
  </figure>
{:else if (mediaKind === "video" || mediaKind === "audio") && mediaUrl}
  <p class="mv-caption"><code>{path}</code></p>
  {#key path}
    <MediaPlayback src={mediaUrl} name={fileNameOf(path)} kind={mediaKind} {onError} />
  {/key}
{:else if mediaKind === "pdf" && mediaUrl}
  <iframe class="mv-frame" src={mediaUrl} title={fileNameOf(path)}></iframe>
  <p class="mv-caption"><code>{path}</code></p>
{:else if isTextualKind(mediaKind)}
  {#key path}
    <MediaText {path} kind={mediaKind} />
  {/key}
{:else}
  <div class="mv-fallback">
    <strong>{fileNameOf(path)}</strong>
    <p>No browser can render .{ext} inline. Download it, or open it in an app that handles the format.</p>
    {#if downloadHref}
      <a class="mv-download" href={downloadHref} download={fileNameOf(path)}>Download file</a>
    {/if}
  </div>
{/if}

<style>
  .mv-figure { margin: 0; display: grid; gap: 0.625rem; justify-items: center; min-width: 0; }
  .mv-figure img { max-width: 100%; max-height: 26rem; object-fit: contain; border-radius: 0.375rem; transition: transform 160ms ease; }
  .mv-figure figcaption, .mv-caption { margin: 0; font-size: 0.8125rem; color: var(--muted); overflow-wrap: anywhere; }
  .mv-caption { color: #d6d8e0; }
  .mv-frame { width: 100%; min-height: 32rem; border: 0; border-radius: 0.375rem; background: #ffffff; }
  .mv-fallback { display: grid; gap: 0.5rem; justify-items: center; text-align: center; padding: 1.5rem 1rem; max-width: 30rem; }
  .mv-fallback p { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .mv-download {
    display: inline-flex; align-items: center; min-height: var(--ui-control-height); padding: 0.5rem 0.875rem;
    border: 1px solid var(--accent); border-radius: 0.375rem; background: var(--accent); color: var(--accent-text);
    font-size: 0.8125rem; font-weight: 600; text-decoration: none;
  }
  .mv-universal-wrap { width: 100%; display: grid; gap: 0.5rem; min-width: 0; }
  .mv-universal-bar { display: flex; justify-content: flex-end; }
  .mv-toggle-btn {
    min-height: var(--ui-control-height); padding: 0.35rem 0.75rem; border: 1px solid var(--border);
    border-radius: 0.375rem; background: var(--panel); color: var(--text); font-size: 0.8125rem; cursor: pointer;
  }
</style>
