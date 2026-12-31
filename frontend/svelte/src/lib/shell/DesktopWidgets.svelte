<script lang="ts">
  import "./DesktopWidgets.css";
  import { onMount, tick } from "svelte";
  import type { ChromeProfile } from "./chrome-profile.ts";
  import WidgetPicker from "./WidgetPicker.svelte";
  import WidgetCard from "./WidgetCard.svelte";
  import type { SysStats } from "../host-api.ts";
  import { sharedSysStatsStore } from "../sys-stats-store.ts";
  import {
    WIDGET_META,
    readWidgetState,
    setWidgetSize,
    setWidgetsOn,
    sizeOf,
    toggleWidget,
    toggleWidgetFromPicker,
    writeWidgetState,
    type WidgetId,
    type WidgetSize,
    type WidgetState,
  } from "./widget-registry.ts";
  import { moveVisibleWidget, visibleWidgets } from "./widget-visibility.ts";

  const DATA_WIDGET_IDS = new Set<WidgetId>(WIDGET_META.filter((w) => w.data).map((w) => w.id));

  // The desktop widget stack: a glanceable, editable set on the wallpaper layer.
  //
  // Subscribes to the shared ref-counted `/api/v1/sys/stats` store so widgets, menu bar
  // telemetry, and System Monitor share one poller and stop polling when hidden.
  let {
    chrome = "macos",
    pollMs = 4_000,
  }: {
    chrome?: ChromeProfile;
    pollMs?: number;
  } = $props();

  // Reserve the saved widget column in the first layout. Adding it after the
  // icon grid measures its width changes drag targets under the pointer.
  let config = $state.raw<WidgetState>(readWidgetState());
  let pickerOpen = $state(false);
  let opener = $state<HTMLButtonElement>();
  let returnFocus: HTMLElement | null = null;
  let visible = $derived(visibleWidgets(config));
  let hasWidgets = $derived(config.on && visible.length > 0);
  let now = $state(new Date());
  let stats = $state<SysStats | null>(null);
  let dragId = $state<WidgetId | null>(null);
  let dropIndex = $state<number | null>(null);
  // Drag reordering is a desktop affordance; iOS and Android keep their own horizontal row
  // without a sub-44px grip, so only desktop shells get the handle.
  let reorderable = $derived(chrome !== "ios" && chrome !== "android");
  let needsStats = $derived(
    pickerOpen || (config.on && visible.some((id) => DATA_WIDGET_IDS.has(id))),
  );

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

  let needsTime = $derived(pickerOpen || (config.on && visible.some((id) => id === "clock" || id === "calendar")));
  $effect(() => {
    if (!needsTime) return;
    function updateTime() {
      now = new Date();
      timer = window.setTimeout(updateTime, 60_000 - (Date.now() % 60_000));
    }
    let timer: number;
    updateTime();
    return () => window.clearTimeout(timer);
  });

  onMount(() => {
    const editWidgets = () => openPicker();
    window.addEventListener("mso:edit-widgets", editWidgets);
    return () => window.removeEventListener("mso:edit-widgets", editWidgets);
  });

  function openPicker(trigger?: HTMLButtonElement) {
    if (pickerOpen) return;
    const active = document.activeElement;
    returnFocus = trigger ?? (active instanceof HTMLElement && active !== document.body ? active : null);
    pickerOpen = true;
  }

  async function closePicker() {
    pickerOpen = false;
    await tick();
    if (pickerOpen) return;
    if (returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true });
    else opener?.focus();
    returnFocus = null;
  }

  const persist = (next: WidgetState) => {
    config = next;
    writeWidgetState(next);
  };

  function handleResize(id: WidgetId, size: WidgetSize) {
    persist(setWidgetSize(config, id, size));
  }

  async function handleRemove(id: WidgetId) {
    const hadFocus = document.activeElement instanceof HTMLElement &&
      document.activeElement.classList.contains("widget-remove");
    persist(toggleWidget(config, id));
    if (hadFocus) {
      await tick();
      opener?.focus();
    }
  }

  function reorderWidget(id: WidgetId, toIndex: number) {
    const next = moveVisibleWidget(config, id, toIndex);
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
    const from = visible.indexOf(dragId);
    if (from === -1 || from === index) return null;
    return from < index ? "after" : "before";
  }

</script>

<div class="desktop-widgets" data-chrome={chrome} data-mode="stack" data-empty={!hasWidgets} role="group" aria-label="Desktop widgets">
  <button
    type="button"
    class="desktop-widgets-edit"
    aria-label={hasWidgets ? "Edit widgets" : "Add widgets"}
    aria-haspopup="dialog"
    title={hasWidgets ? "Edit widgets" : undefined}
    bind:this={opener}
    onclick={(event) => openPicker(event.currentTarget)}
  >
    {#if hasWidgets}
      <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
        <rect x="2.5" y="2.5" width="6" height="6" rx="1" />
        <rect x="2.5" y="11.5" width="6" height="6" rx="1" />
        <rect x="11.5" y="11.5" width="6" height="6" rx="1" />
        <path d="M14.5 2.5v6M11.5 5.5h6" stroke-linecap="round" />
      </svg>
    {:else}
      <span aria-hidden="true">+</span> Add widgets
    {/if}
  </button>

  {#if hasWidgets}
    {#each visible as id, index (id)}
      <!-- svelte-ignore a11y_no_static_element_interactions: the grip button owns keyboard reordering; this wrapper is only the drop target. -->
      <div
        class="desktop-widget-slot"
        ondragover={(event) => handleDragOver(event, index)}
        ondrop={(event) => handleDrop(event, index)}
      >
        <WidgetCard
          {id}
          {index}
          count={visible.length}
          size={sizeOf(config, id)}
          {stats}
          {now}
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
  {/if}
</div>

{#if pickerOpen}
  <WidgetPicker
    {chrome}
    {config}
    {stats}
    {now}
    onClose={closePicker}
    onToggle={(id) => persist(toggleWidgetFromPicker(config, id))}
    onVisibilityChange={(on) => persist(setWidgetsOn(config, on))}
  />
{/if}
