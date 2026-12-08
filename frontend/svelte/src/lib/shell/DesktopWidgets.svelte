<script lang="ts">
  import "./DesktopWidgets.css";
  import { onMount } from "svelte";
  import WidgetCard from "./WidgetCard.svelte";
  import type { SysStats } from "../host-api.ts";
  import { sharedSysStatsStore } from "../sys-stats-store.ts";
  import {
    WIDGET_META,
    moveWidget,
    readWidgetState,
    setWidgetSize,
    setWidgetsOn,
    sizeOf,
    toggleWidget,
    writeWidgetState,
    type WidgetId,
    type WidgetSize,
    type WidgetState,
  } from "./widget-registry.ts";

  const DATA_WIDGET_IDS = new Set<WidgetId>(WIDGET_META.filter((w) => w.data).map((w) => w.id));

  // The desktop widget stack: a glanceable, editable set on the wallpaper layer.
  //
  // Subscribes to the shared ref-counted `/api/v1/sys/stats` store so widgets, menu bar
  // telemetry, and System Monitor share one poller and stop polling when hidden.
  let {
    chrome = "macos",
    pollMs = 4_000,
  }: {
    chrome?: string;
    pollMs?: number;
  } = $props();

  let config = $state<WidgetState>({ on: true, enabled: [], sizes: {} });
  let stats = $state<SysStats | null>(null);
  let ready = $state(false);
  let dragId = $state<WidgetId | null>(null);
  let dropIndex = $state<number | null>(null);
  // Drag reordering is a desktop affordance; iOS and Android keep their own horizontal row
  // without a sub-44px grip, so only desktop shells get the handle.
  let reorderable = $derived(chrome !== "ios" && chrome !== "android");
  let needsStats = $derived(
    ready && config.on && config.enabled.some((id) => DATA_WIDGET_IDS.has(id)),
  );

  onMount(() => {
    config = readWidgetState();
    ready = true;
  });

  $effect(() => {
    if (!needsStats) return;
    const sub = sharedSysStatsStore.subscribe(
      (snap) => {
        if (snap.stats) stats = snap.stats;
      },
      { pollMs, active: true },
    );
    return () => sub.unsubscribe();
  });

  const persist = (next: WidgetState) => {
    config = next;
    writeWidgetState(next);
  };

  function handleResize(id: WidgetId, size: WidgetSize) {
    persist(setWidgetSize(config, id, size));
  }

  function handleRemove(id: WidgetId) {
    persist(toggleWidget(config, id));
  }

  function reorderWidget(id: WidgetId, toIndex: number) {
    const next = moveWidget(config, id, toIndex);
    if (next !== config) persist(next);
  }

  function handleDragStart(id: WidgetId) {
    dragId = id;
    dropIndex = null;
  }

  function handleDragOver(event: DragEvent, index: number) {
    if (!dragId) return;
    // preventDefault marks the slot as a valid drop target; without it the browser
    // refuses the drop and the card snaps back.
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    if (dropIndex !== index) dropIndex = index;
  }

  function handleDrop(event: DragEvent, index: number) {
    if (!dragId) return;
    event.preventDefault();
    const id = dragId;
    handleDragEnd();
    reorderWidget(id, index);
  }

  function handleDragEnd() {
    dragId = null;
    dropIndex = null;
  }

  /** The card lands in the hovered slot: dragging down lands after it, dragging up
   *  lands before it. Mirrors moveWidget's original-index insertion. */
  function dropInsertionEdge(index: number): "before" | "after" | null {
    if (!dragId || dropIndex !== index) return null;
    const from = config.enabled.indexOf(dragId);
    if (from === -1 || from === index) return null;
    return from < index ? "after" : "before";
  }

  function showAll() {
    persist(setWidgetsOn(config, true));
  }
</script>

{#if ready && config.on && config.enabled.length > 0}
  <div class="desktop-widgets" data-chrome={chrome} data-mode="stack" aria-label="Desktop widgets">
    {#each config.enabled as id, index (id)}
      <!-- svelte-ignore a11y_no_static_element_interactions: the grip button owns keyboard reordering; this wrapper is only the drop target. -->
      <div
        class="desktop-widget-slot"
        ondragover={(event) => handleDragOver(event, index)}
        ondrop={(event) => handleDrop(event, index)}
      >
        <WidgetCard
          {id}
          {index}
          count={config.enabled.length}
          size={sizeOf(config, id)}
          {stats}
          dragging={dragId === id}
          dropTarget={dropIndex === index && dragId !== null && dragId !== id}
          dropEdge={dropInsertionEdge(index)}
          onRemove={handleRemove}
          onResize={handleResize}
          onReorder={reorderable ? reorderWidget : undefined}
          onDragStart={handleDragStart}
          onDragEnd={handleDragEnd}
        />
      </div>
    {/each}
  </div>
{:else if ready && config.on && config.enabled.length === 0}
  <!-- Hidden on purpose is different from not loaded: offer the way back. -->
  <button type="button" class="desktop-widgets-restore" onclick={showAll}>Show desktop widgets</button>
{/if}
