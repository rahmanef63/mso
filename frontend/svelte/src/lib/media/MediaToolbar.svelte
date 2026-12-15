<script lang="ts">
  import { ZOOM_STEP } from "./media-format.ts";

  let {
    zoom, rotation, mediaKind, hasSiblings, canReset, inspectorOpen, downloadHref,
    onZoomOut, onZoomIn, onFit, onReset, onRotate, onPrev, onNext, onToggleInspector,
  }: {
    zoom: number;
    rotation: number;
    mediaKind: string;
    hasSiblings: boolean;
    canReset: boolean;
    inspectorOpen: boolean;
    downloadHref: string | null;
    onZoomOut: () => void;
    onZoomIn: () => void;
    onFit: () => void;
    onReset: () => void;
    onRotate: () => void;
    onPrev: () => void;
    onNext: () => void;
    onToggleInspector: () => void;
  } = $props();
</script>

<div class="mv-toolbar" role="toolbar" aria-label="Viewer controls">
  {#if downloadHref}
    <a class="mv-download-btn" href={downloadHref} download>Download</a>
  {/if}
  <button type="button" disabled={!canReset} onclick={onZoomOut} aria-label={`Zoom out by ${ZOOM_STEP * 100} percent`}>Zoom out</button>
  <span class="mv-zoom">{Math.round(zoom * 100)}%</span>
  <button type="button" disabled={!canReset} onclick={onZoomIn} aria-label={`Zoom in by ${ZOOM_STEP * 100} percent`}>Zoom in</button>
  <button type="button" disabled={!canReset} onclick={onFit} aria-pressed={zoom === 1}>Fit</button>
  <button type="button" disabled={!canReset && rotation === 0} onclick={onReset}>Reset</button>
  <button type="button" disabled={mediaKind !== "image"} onclick={onRotate} aria-label={`Rotate preview, currently ${rotation} degrees`}>Rotate</button>
  <button type="button" disabled={!hasSiblings} onclick={onPrev}>Previous</button>
  <button type="button" disabled={!hasSiblings} onclick={onNext}>Next</button>
  <button type="button" aria-pressed={inspectorOpen} onclick={onToggleInspector}>Metadata</button>
</div>

<style>
  .mv-toolbar { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
  .mv-toolbar button { font-size: 0.8125rem; padding: 0.25rem 0.5rem; }
  .mv-toolbar .mv-download-btn {
    font-size: 0.8125rem;
    padding: 0.25rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 0.25rem;
    color: var(--text);
    text-decoration: none; display: grid; place-items: center; min-height: var(--ui-control-height);
  }
  .mv-zoom { font-family: var(--font-mono); font-size: 0.75rem; color: var(--muted); min-width: 2.5rem; text-align: center; }
  @container feature (max-width: 400px) {
    .mv-toolbar { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); width: 100%; }
    .mv-toolbar button { overflow-wrap: anywhere; padding-inline: 0.25rem; }
    .mv-toolbar .mv-download-btn { grid-column: 1 / -1; text-align: center; }
  }
</style>
