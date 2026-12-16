<script lang="ts">
  import "./WidgetCard.css";
  import { tick } from "svelte";
  import { readLocalWidget, readWidget } from "./widget-data.ts";
  import type { SysStats } from "../host-api.ts";
  import { WIDGET_META, type WidgetId, type WidgetSize } from "./widget-registry.ts";

  // One card on the wallpaper layer. It owns no data of its own: the desktop fetches
  // /api/v1/sys/stats once and passes it down, so five widgets do not mean five polls.
  let {
    id,
    size = "m",
    stats = null,
    now = new Date(),
    index = 0,
    count = 1,
    dragging = false,
    dropTarget = false,
    dropEdge = null,
    onRemove,
    onResize,
    onReorder,
    onDragStart,
    onDragEnd,
  }: {
    id: WidgetId;
    size?: WidgetSize;
    stats?: SysStats | null;
    now?: Date;
    index?: number;
    count?: number;
    dragging?: boolean;
    dropTarget?: boolean;
    /** Which edge of the hovered card the dragged one will land on. */
    dropEdge?: "before" | "after" | null;
    onRemove?: (id: WidgetId) => void;
    onResize?: (id: WidgetId, size: WidgetSize) => void;
    onReorder?: (id: WidgetId, toIndex: number) => void;
    onDragStart?: (id: WidgetId) => void;
    onDragEnd?: () => void;
  } = $props();

  let meta = $derived(WIDGET_META.find((widget) => widget.id === id));
  let title = $derived(meta?.title ?? id);
  let reading = $derived(readLocalWidget(id, now) ?? readWidget(id, stats));
  // A widget with no data yet shows its title and an empty body, not a fake zero.
  let hasMeter = $derived(reading?.pct !== null && reading?.pct !== undefined);
  // Reordering is keyboard-first: the live region announces the slot the widget landed in.
  let moveStatus = $state("");
  let gripEl = $state<HTMLButtonElement | null>(null);

  async function handleGripKeydown(event: KeyboardEvent) {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    const step = event.key === "ArrowUp" ? -1 : 1;
    const target = Math.max(0, Math.min(count - 1, index + step));
    if (target === index) {
      moveStatus = event.key === "ArrowUp" ? "Already first." : "Already last.";
      return;
    }
    onReorder?.(id, target);
    moveStatus = `Moved ${title} to position ${target + 1} of ${count}.`;
    // The keyed card keeps its DOM node, but the parent still reorders the list. Put
    // focus back explicitly so a second keypress continues from the same grip.
    await tick();
    gripEl?.focus();
  }

  function handleGripDragStart(event: DragEvent) {
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      // Firefox needs payload before a drag starts; the parent keeps the authoritative id.
      event.dataTransfer.setData("text/plain", id);
    }
    onDragStart?.(id);
  }
</script>

<article
  class="widget-card"
  data-size={size}
  data-widget={id}
  data-has-data={reading ? "true" : "false"}
  data-dragging={dragging ? "true" : "false"}
  data-drop-target={dropTarget ? "true" : "false"}
  data-drop-edge={dropTarget ? dropEdge ?? undefined : undefined}
  aria-label={title}
>
  <header class="widget-head">
    {#if onReorder && count >= 2}
      <button
        type="button"
        class="widget-grip"
        draggable="true"
        bind:this={gripEl}
        aria-label={`Reorder ${title}. Position ${index + 1} of ${count}. Use Arrow Up or Arrow Down to move.`}
        onkeydown={handleGripKeydown}
        ondragstart={handleGripDragStart}
        ondragend={() => onDragEnd?.()}
      >
        <svg viewBox="0 0 10 16" aria-hidden="true" focusable="false">
          <circle cx="3" cy="3" r="1.1" />
          <circle cx="7" cy="3" r="1.1" />
          <circle cx="3" cy="8" r="1.1" />
          <circle cx="7" cy="8" r="1.1" />
          <circle cx="3" cy="13" r="1.1" />
          <circle cx="7" cy="13" r="1.1" />
        </svg>
      </button>
    {/if}
    <h3 class="widget-title">{title}</h3>
    {#if onResize}
      <div class="widget-actions">
        {#each ["s", "m", "l"] as const as option (option)}
          <button
            type="button"
            class="widget-size"
            aria-pressed={size === option}
            aria-label={`${title}: ${option === "s" ? "small" : option === "m" ? "medium" : "large"}`}
            onclick={() => onResize(id, option)}
          >{option.toUpperCase()}</button>
        {/each}
        {#if onRemove}
          <button type="button" class="widget-remove" aria-label={`Remove ${title}`} onclick={() => onRemove(id)}>
            ×
          </button>
        {/if}
      </div>
    {/if}
  </header>

  {#if onReorder}
    <p class="widget-drag-status" role="status" aria-live="polite">{moveStatus}</p>
  {/if}

  {#if reading}
    <p class="widget-value">{reading.value}</p>
    {#if reading.detail}<p class="widget-detail">{reading.detail}</p>{/if}
    {#if hasMeter}
      <div
        class="widget-meter"
        role="meter"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={reading.pct}
        aria-label={title}
      >
        <span class="widget-meter-fill" style:width={`${reading.pct}%`}></span>
      </div>
    {/if}
  {:else}
    <p class="widget-empty">{meta?.data ? "Waiting for data" : "Unavailable in this version"}</p>
  {/if}
</article>
