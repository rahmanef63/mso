<script lang="ts">
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import TaskbarPreview from "./TaskbarPreview.svelte";
  import { windowsForApp, windowCountLabel, windowLabels } from "./taskbar-preview.ts";
  import type { WindowState } from "./window-store.ts";
  import type { DockAppDef } from "./shell-registry.ts";

  let {
    available, dockApps, openWindows, focusedApp, onClick, onRestoreWindow, onContextMenu,
  }: {
    available: number;
    dockApps: readonly DockAppDef[];
    openWindows: readonly WindowState[];
    focusedApp?: string | null;
    onClick: (item: DockAppDef) => void;
    onRestoreWindow: (id: string) => void;
    onContextMenu: (event: MouseEvent, item: DockAppDef) => void;
  } = $props();

  let hoverApp = $state<string | null>(null);
  let expanded = $state(false);
  let more = $state<HTMLButtonElement>();
  let popup = $state<HTMLElement>();
  let capacity = $derived(Math.max(1, Math.floor(available / 44)));
  let visible = $derived.by(() => {
    if (capacity >= dockApps.length) return dockApps;
    const running = new Set(openWindows.map(win => win.app));
    const byPriority = [
      ...dockApps.filter(item => item.app === focusedApp),
      ...dockApps.filter(item => item.app !== focusedApp && running.has(item.app)),
      ...dockApps.filter(item => !running.has(item.app)),
    ];
    const selected = new Set(byPriority.slice(0, capacity - 1));
    return dockApps.filter(item => selected.has(item));
  });
  let overflow = $derived(dockApps.filter(item => !visible.includes(item)));
  let labels = $derived(windowLabels(openWindows));

  function closeOutside(event: Event) {
    const target = event.target as Node;
    if (!more?.contains(target) && !popup?.contains(target)) expanded = false;
  }

  function handleKey(event: KeyboardEvent) {
    if (event.key === "Escape" && expanded) {
      expanded = false;
      more?.focus();
    }
  }

  $effect(() => {
    if (!overflow.length) expanded = false;
    if (expanded) popup?.querySelector("button")?.focus();
  });
</script>

<svelte:window onkeydown={handleKey} onpointerdown={closeOutside} onfocusin={closeOutside} />

<div class="tb-apps" role="group" aria-label="Pinned and open apps">
  {#each visible as item (item.app)}
    {@const windows = windowsForApp(openWindows, item.app)}
    {@const count = windowCountLabel(windows.length)}
    {@const focused = focusedApp === item.app && windows.length > 0}
    {@const minimized = windows.length === 1 && windows[0].minimized}
    <div class="tb-app-wrap">
      <button
        type="button"
        class="tb-icon-btn tb-app-btn"
        data-taskbar-app={item.app}
        class:running={windows.length > 0}
        class:focused
        aria-label={minimized ? "Restore " + windows[0].title : count ? item.label + ", " + count : item.label}
        title={minimized ? "Restore " + windows[0].title : item.title}
        onclick={() => onClick(item)}
        onpointerenter={(event) => { if (event.pointerType === "mouse") hoverApp = item.app; }}
        onpointerleave={() => { hoverApp = null; }}
        oncontextmenu={(event) => onContextMenu(event, item)}
      >
        <span class="tb-app-icon"><AppSquircleIcon app={item.app} chrome="windows" /></span>
        {#if windows.length}
          <span class="tb-pill" class:focused aria-hidden="true"></span>
        {/if}
      </button>
      {#if windows.length}
        <TaskbarPreview active={hoverApp === item.app} title={item.title} {windows} onFocus={onRestoreWindow} />
      {/if}
    </div>
  {/each}
  {#if overflow.length}
    <button type="button" class="tb-icon-btn" data-taskbar-overflow aria-label="More apps" title="More apps"
      bind:this={more} aria-expanded={expanded} onclick={() => { expanded = !expanded; }}>
      <svg class="tb-glyph" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
        <circle cx="4" cy="10" r="1.5" /><circle cx="10" cy="10" r="1.5" /><circle cx="16" cy="10" r="1.5" />
      </svg>
    </button>
    {#if expanded}
      <div class="tb-flyout tb-overflow" role="group" aria-label="More apps" bind:this={popup}>
        {#each overflow as item (item.app)}
          {@const windows = windowsForApp(openWindows, item.app)}
          {#each windows as win (win.id)}
            <button type="button" onclick={() => { expanded = false; onRestoreWindow(win.id); }}
              oncontextmenu={(event) => onContextMenu(event, item)}>
              <span class="tb-app-icon"><AppSquircleIcon app={item.app} chrome="windows" /></span>
              {win.minimized ? "Restore " + labels.get(win.id) : labels.get(win.id)}
            </button>
          {:else}
            <button type="button" onclick={() => { expanded = false; onClick(item); }}
              oncontextmenu={(event) => onContextMenu(event, item)}>
              <span class="tb-app-icon"><AppSquircleIcon app={item.app} chrome="windows" /></span>
              {item.title}
            </button>
          {/each}
        {/each}
      </div>
    {/if}
  {/if}
</div>
