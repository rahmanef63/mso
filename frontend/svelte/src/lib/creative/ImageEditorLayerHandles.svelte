<script lang="ts">
  import { cornerPoint, docPointToStagePoint, layerBounds, resizeLayer, type LayerCorner } from "./image-editor-resize.ts";
  import type { EditorDocument, EditorLayer, Point } from "./image-editor-types.ts";

  let { doc, layer, displayScale, toDoc, onBegin, onResize, onEnd }: {
    doc: EditorDocument;
    layer: EditorLayer;
    displayScale: number;
    toDoc: (event: PointerEvent) => Point;
    onBegin: (id: string) => void;
    onResize: (layer: EditorLayer) => void;
    onEnd: (changed: boolean) => void;
  } = $props();

  const CORNERS: readonly LayerCorner[] = ["nw", "ne", "sw", "se"];
  let drag: { corner: LayerCorner; start: EditorLayer; grab: Point; changed: boolean } | null = null;

  let box = $derived(layerBounds(layer));
  let marks = $derived.by(() => {
    if (!box) return [];
    const points = CORNERS.map((corner) => {
      const at = docPointToStagePoint(cornerPoint(box, corner), doc.width, doc.height, doc.transform);
      return { corner, x: at.x * displayScale, y: at.y * displayScale };
    });
    const midX = (points[0]!.x + points[3]!.x) / 2, midY = (points[0]!.y + points[3]!.y) / 2;
    // Names and cursors follow what is on screen, also when the picture is rotated or flipped.
    return points.map((p) => ({ ...p, top: p.y < midY, left: p.x < midX }));
  });
  let frame = $derived({
    left: Math.min(...marks.map((m) => m.x)), top: Math.min(...marks.map((m) => m.y)),
    right: Math.max(...marks.map((m) => m.x)), bottom: Math.max(...marks.map((m) => m.y)),
  });

  /** Photos keep their proportions and shapes are free; Shift swaps the two. */
  const ratioFor = (shift: boolean) => (layer.kind === "image") !== shift;

  function start(corner: LayerCorner, event: PointerEvent) {
    if (!box || event.button !== 0) return;
    event.stopPropagation();
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    const at = cornerPoint(box, corner), pt = toDoc(event);
    onBegin(layer.id);
    drag = { corner, start: layer, grab: { x: at.x - pt.x, y: at.y - pt.y }, changed: false };
  }

  function move(event: PointerEvent) {
    if (!drag) return;
    const pt = toDoc(event);
    drag.changed = true;
    onResize(resizeLayer(drag.start, drag.corner, { x: pt.x + drag.grab.x, y: pt.y + drag.grab.y }, ratioFor(event.shiftKey)));
  }

  function end() {
    if (!drag) return;
    onEnd(drag.changed);
    drag = null;
  }

  function nudge(corner: LayerCorner, event: KeyboardEvent) {
    const grow = event.key === "ArrowRight" || event.key === "ArrowDown" ? 1 : event.key === "ArrowLeft" || event.key === "ArrowUp" ? -1 : 0;
    if (!grow || !box) return;
    event.preventDefault();
    event.stopPropagation();
    const step = grow * (event.shiftKey ? 20 : 4), at = cornerPoint(box, corner);
    const across = event.key === "ArrowLeft" || event.key === "ArrowRight";
    const west = corner === "nw" || corner === "sw", north = corner === "nw" || corner === "ne";
    const ratio = layer.kind !== "shape" && box.height > 0 ? box.width / box.height : null;
    // Right and Down enlarge, Left and Up shrink, whichever corner has focus.
    const dx = ratio !== null ? (across ? step : step * ratio) : across ? step : 0;
    const dy = ratio !== null ? dx / ratio : across ? 0 : step;
    onBegin(layer.id);
    onResize(resizeLayer(layer, corner, { x: at.x + (west ? -dx : dx), y: at.y + (north ? -dy : dy) }, ratio !== null));
    onEnd(true);
  }
</script>

{#if box}
  <div class="layer-frame" data-layer-frame role="group" aria-label={`Resize ${layer.name}`}
    style="left: {frame.left}px; top: {frame.top}px; width: {frame.right - frame.left}px; height: {frame.bottom - frame.top}px;">
    {#each marks as mark (mark.corner)}
      <button type="button" class="grip" class:falling={mark.top === mark.left} data-corner={mark.corner}
        style="left: {mark.x - frame.left}px; top: {mark.y - frame.top}px;"
        aria-label={`Resize from the ${mark.top ? "top" : "bottom"} ${mark.left ? "left" : "right"}, drag or use the arrow keys`}
        onpointerdown={(e) => start(mark.corner, e)} onpointermove={move} onpointerup={end} onpointercancel={end}
        onkeydown={(e) => nudge(mark.corner, e)}></button>
    {/each}
  </div>
{/if}

<style>
  .layer-frame { position: absolute; box-sizing: border-box; pointer-events: none; outline: 1.5px solid var(--accent); }
  .layer-frame .grip {
    position: absolute; width: 0.85rem; height: 0.85rem; min-width: 0; min-height: 0; padding: 0; transform: translate(-50%, -50%);
    border: 1.5px solid var(--accent-text); border-radius: var(--ui-control-radius); background: var(--accent);
    pointer-events: auto; touch-action: none; cursor: nesw-resize;
  }
  .layer-frame .grip.falling { cursor: nwse-resize; }
  @media (pointer: coarse) { .grip::after { content: ""; position: absolute; inset: -0.9rem; } }
</style>
