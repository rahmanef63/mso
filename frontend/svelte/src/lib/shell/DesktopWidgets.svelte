<script lang="ts">
  import "./DesktopWidgets.css";
  import { onMount } from "svelte";
  import WidgetCard from "./WidgetCard.svelte";
  import { readStats, type SysStats } from "../host-api.ts";
  import {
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

  function showAll() {
    persist(setWidgetsOn(config, true));
  }
</script>

{#if ready && config.on && config.enabled.length > 0}
  <div class="desktop-widgets" data-chrome={chrome} data-mode="stack" aria-label="Desktop widgets">
    {#each config.enabled as id (id)}
      <WidgetCard
        {id}
        size={sizeOf(config, id)}
        {stats}
        onRemove={handleRemove}
        onResize={handleResize}
      />
    {/each}
  </div>
{:else if ready && config.on && config.enabled.length === 0}
  <!-- Hidden on purpose is different from not loaded: offer the way back. -->
  <button type="button" class="desktop-widgets-restore" onclick={showAll}>Show desktop widgets</button>
{/if}
