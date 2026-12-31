<script lang="ts">
  import { ZOOM_STEP, ZOOM_MIN, ZOOM_MAX } from "./media-format.ts";

  let {
    zoom, rotation, mediaKind, hasSiblings, inspectorOpen, downloadHref,
    onZoomOut, onZoomIn, onReset, onRotate, onPrev, onNext, onToggleInspector,
  }: {
    zoom: number;
    rotation: number;
    mediaKind: string;
    hasSiblings: boolean;
    inspectorOpen: boolean;
    downloadHref: string | null;
    onZoomOut: () => void;
    onZoomIn: () => void;
    onReset: () => void;
    onRotate: () => void;
    onPrev: () => void;
    onNext: () => void;
    onToggleInspector: () => void;
  } = $props();
</script>

<div class="mv-toolbar" role="group" aria-label="Viewer controls">
  {#if hasSiblings}
    <button type="button" aria-label="Previous" title="Previous file" onclick={onPrev}><svg width="16" height="16" aria-hidden="true"><use href="#g-chevron-left"/></svg></button>
    <button type="button" aria-label="Next" title="Next file" onclick={onNext}><svg width="16" height="16" aria-hidden="true"><use href="#g-chevron-right"/></svg></button>
  {/if}
  {#if mediaKind === "image"}
    <button type="button" disabled={zoom <= ZOOM_MIN} onclick={onZoomOut} title="Zoom out" aria-label={`Zoom out by ${ZOOM_STEP * 100} percent`}>−</button>
    <span class="mv-zoom">{Math.round(zoom * 100)}%</span>
    <button type="button" disabled={zoom >= ZOOM_MAX} onclick={onZoomIn} title="Zoom in" aria-label={`Zoom in by ${ZOOM_STEP * 100} percent`}>+</button>
    <button type="button" disabled={zoom === 1 && rotation === 0} onclick={onReset}>Reset</button>
    <button type="button" onclick={onRotate} aria-label={`Rotate preview, currently ${rotation} degrees`}>Rotate</button>
  {/if}
  {#if downloadHref && mediaKind !== "unsupported"}
    <a class="mv-download-btn" href={downloadHref} download>Download</a>
  {/if}
  <button type="button" aria-expanded={inspectorOpen} onclick={onToggleInspector}>Metadata</button>
</div>

<style>
  .mv-toolbar { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
  .mv-toolbar button { display: grid; place-items: center; min-width: var(--ui-control-height); }
  .mv-toolbar .mv-download-btn {
    font-size: 0.8125rem;
    padding: 0.25rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    color: var(--text);
    text-decoration: none; display: grid; place-items: center; min-height: var(--ui-control-height);
  }
  .mv-zoom { font-family: var(--font-mono); font-size: 0.75rem; color: var(--muted); min-width: 2.5rem; text-align: center; }
</style>
