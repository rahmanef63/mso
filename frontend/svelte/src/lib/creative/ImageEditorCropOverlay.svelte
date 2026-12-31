<script lang="ts">
  import {
    CROP_ASPECTS,
    type CropAspect,
    type CropRect,
  } from "./image-editor-state.ts";
  import { dragCropRect, type CropHandle } from "./image-editor-geometry.ts";


  let {
    stageWidth,
    stageHeight,
    displayScale,
    cropAspect,
    cropRect = $bindable<CropRect>(),
    onApply,
    onCancel,
  }: {
    stageWidth: number;
    stageHeight: number;
    displayScale: number;
    cropAspect: CropAspect;
    cropRect: CropRect;
    onApply: () => void;
    onCancel: () => void;
  } = $props();

  let cropDrag = $state<{ handle: CropHandle; startX: number; startY: number; startRect: CropRect } | null>(null);

  function startCropDrag(handle: CropHandle, event: PointerEvent) {
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId);
    cropDrag = { handle, startX: event.clientX, startY: event.clientY, startRect: { ...cropRect } };
  }

  let ratio = $derived(CROP_ASPECTS.find((a) => a.id === cropAspect)?.ratio ?? null);

  function moveCropDrag(event: PointerEvent) {
    if (!cropDrag) return;
    const dx = (event.clientX - cropDrag.startX) / displayScale;
    const dy = (event.clientY - cropDrag.startY) / displayScale;
    cropRect = dragCropRect(cropDrag.startRect, cropDrag.handle, dx, dy, ratio, stageWidth, stageHeight);
  }

  function nudge(handle: CropHandle, event: KeyboardEvent) {
    const step = event.shiftKey ? 10 : 1;
    const delta = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[event.key];
    if (!delta) return;
    event.preventDefault();
    event.stopPropagation();
    // With a locked ratio only the horizontal delta counts, so a vertical arrow maps onto it.
    const vertical = (handle === "nw" || handle === "se" ? delta[1]! : -delta[1]!) * (ratio ?? 1);
    const dx = ratio !== null && handle !== "move" && delta[0] === 0 ? vertical : delta[0]!;
    cropRect = dragCropRect(cropRect, handle, dx, delta[1]!, ratio, stageWidth, stageHeight);
  }

  const HANDLES = [["nw", "top left"], ["ne", "top right"], ["sw", "bottom left"], ["se", "bottom right"]] as const;
</script>

<div
  class="crop-layer"
  role="application"
  aria-label="Crop selection overlay"
  onpointermove={moveCropDrag}
  onpointerup={() => { cropDrag = null; }}
  onpointercancel={() => { cropDrag = null; }}
>
  <div
    class="crop-box"
    role="group"
    aria-label="Crop region"
    style="left: {cropRect.x * displayScale}px; top: {cropRect.y * displayScale}px; width: {cropRect.width * displayScale}px; height: {cropRect.height * displayScale}px;"
    onpointerdown={(e) => startCropDrag("move", e)}
  >
    <button type="button" class="mover" aria-label="Move crop region with the arrow keys" onkeydown={(e) => nudge("move", e)}></button>
    {#each HANDLES as [handle, label] (handle)}
      <button type="button" class="handle {handle}" aria-label="Resize {label}, drag or use the arrow keys"
        onpointerdown={(e) => startCropDrag(handle, e)} onkeydown={(e) => nudge(handle, e)}></button>
    {/each}
  </div>
  <div class="crop-hud">
    <span>{Math.round(cropRect.width)}x{Math.round(cropRect.height)}</span>
    <button type="button" class="hud-btn primary" onclick={onApply}>Apply</button>
    <button type="button" class="hud-btn" onclick={onCancel}>Cancel</button>
  </div>
</div>

<style>
  .crop-layer { position: absolute; inset: 0; background: rgba(0, 0, 0, 0.32); }
  .crop-box {
    position: absolute; border: 2px dashed var(--accent); background: rgba(59, 130, 246, 0.08);
    cursor: move; box-sizing: border-box; touch-action: none;
  }
  .crop-box .mover { position: absolute; inset: 0; min-height: 0; padding: 0; border: 0; background: transparent; cursor: move; }
  .crop-box .handle {
    position: absolute; width: 0.85rem; height: 0.85rem; min-height: 0; padding: 0; border-radius: var(--ui-control-radius); touch-action: none;
    background: var(--accent); border: 1.5px solid var(--accent-text);
  }
  .nw { left: -0.425rem; top: -0.425rem; cursor: nwse-resize; }
  .ne { right: -0.425rem; top: -0.425rem; cursor: nesw-resize; }
  .sw { left: -0.425rem; bottom: -0.425rem; cursor: nesw-resize; }
  .se { right: -0.425rem; bottom: -0.425rem; cursor: nwse-resize; }
  .crop-hud {
    position: absolute; top: 0.5rem; left: 50%; transform: translateX(-50%);
    display: flex; align-items: center; gap: 0.375rem; padding: 0.25rem 0.5rem;
    border-radius: var(--command-radius); border: 1px solid var(--border); background: var(--panel-solid);
    font-size: 0.75rem; font-variant-numeric: tabular-nums; box-shadow: var(--shadow-pop);
  }
  .hud-btn { min-height: 1.65rem; padding: 0.15rem 0.45rem; font-size: 0.75rem; }
</style>
