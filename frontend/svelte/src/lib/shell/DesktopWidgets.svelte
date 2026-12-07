<script lang="ts">
  import "./DesktopWidgets.css";
  import { onMount } from "svelte";
  import WidgetCard from "./WidgetCard.svelte";
  import { readStats, type SysStats } from "../host-api.ts";
  import {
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

  // The desktop widget stack: a glanceable, editable set on the wallpaper layer.
  //
  // One stats poll feeds every data widget. v1 had each widget read its own store; with
  // five data widgets that was five timers on one endpoint, which the host deliberately
  // rate-limits (see the sample-reuse window in lib/host/sys.ts).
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

  onMount(() => {
    config = readWidgetState();
    ready = true;

    const ctrl = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;

    const tick = async () => {
      if (ctrl.signal.aborted) return;
      // Polling stops entirely when the stack is hidden: a user who turned widgets off
      // should not still be paying for /api/v1/sys/stats every four seconds.
      if (!config.on || config.enabled.length === 0) {
        timer = setTimeout(() => void tick(), pollMs);
        return;
      }
      try {
        const next = await readStats(ctrl.signal);
        if (!ctrl.signal.aborted) stats = next;
      } catch {
        // A 401 or a host bounce keeps the last sample on screen. Blanking the tiles on
        // one failed poll makes a healthy desktop look broken.
      }
      if (!ctrl.signal.aborted) timer = setTimeout(() => void tick(), pollMs);
    };

    void tick();
    return () => {
      ctrl.abort();
      if (timer) clearTimeout(timer);
    };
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
