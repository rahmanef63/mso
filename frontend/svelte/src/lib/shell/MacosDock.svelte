<script lang="ts">
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import { buildDockEntries, windowsForApp } from "./dock-groups.ts";
  import {
    computeDockFootprint,
    createSpring,
    isDockOccludedByWindows,
    isSpringSettled,
    magnifySlots,
    stepSpring,
    type DockPosition,
    type DockVisibility,
    type SpringState,
  } from "./dock-physics.ts";
  import {
    dockCursorForMagnify,
    dockFit,
    dockIconPx,
    type DockSizeChoice,
    DOCK_GAP_PX as GAP,
    DOCK_MAG_MAX_SCALE as MAG_MAX_SCALE,
    DOCK_MAG_RANGE as MAG_RANGE,
    DOCK_MENUBAR_PX as MENUBAR_H,
    DOCK_SEPARATOR_PX as SEP_W,
  } from "./dock-appearance.ts";
  import type { DockAppDef } from "./shell-registry.ts";
  import type { WindowState } from "./window-store.ts";

  const BOUNCE_MS = 520;

  import { dockSlots, keepDockPopoverVisible } from "./dock-layout.ts";
  import { windowLabels } from "./taskbar-preview.ts";
  import { tick } from "svelte";

  let {
    dockApps,
    openAppSet,
    openWindows = [],
    minimizedWindows = [],
    dockPosition = "bottom",
    dockVisibility = "always",
    dockGrouped = false,
    dockSize = "auto",
    dockMagnify = true,
    onOpenApp,
    onFocusOrOpenApp,
    onFocusWindow,
    onCloseWindow,
    onLaunchpad,
    onMissionControl,
    onRestoreWindow,
    onAppContextMenu,
    onTrash,
  }: {
    dockApps: readonly DockAppDef[];
    openAppSet: ReadonlySet<string>;
    openWindows?: readonly WindowState[];
    minimizedWindows?: readonly WindowState[];
    dockPosition?: DockPosition;
    dockVisibility?: DockVisibility;
    dockGrouped?: boolean;
    dockSize?: DockSizeChoice;
    dockMagnify?: boolean;
    onOpenApp: (app: string, title: string, payload?: unknown, multi?: boolean) => void;
    onFocusOrOpenApp?: (item: DockAppDef) => void;
    onFocusWindow?: (id: string) => void;
    onCloseWindow?: (id: string) => void;
    onLaunchpad: () => void;
    onMissionControl: () => void;
    onRestoreWindow: (id: string) => void;
    onAppContextMenu?: (event: MouseEvent, item: DockAppDef) => void;
    onTrash?: () => void;
  } = $props();

  let viewportWidth = $state(typeof window === "undefined" ? 1440 : window.innerWidth);
  let viewportHeight = $state(typeof window === "undefined" ? 900 : window.innerHeight);
  let shellEl = $state<HTMLElement | null>(null);
  let rowEl = $state<HTMLElement | null>(null);
  let brokenImages = $state<Record<string, boolean>>({});
  let bounceKey = $state<string | null>(null);
  let bounceSeq = $state(0);
  let trashToast = $state<{ title: string; detail: string } | null>(null);
  let trashToastTimer: ReturnType<typeof setTimeout> | null = null;
  let openGroupId = $state<string | null>(null);
  let previewAppId = $state<string | null>(null);
  let previewCloseTimer: ReturnType<typeof setTimeout> | null = null;
  let edgeRevealed = $state(false);
  let dockFocused = $state(false);
  let triggerEls: Record<string, HTMLButtonElement | null> = {};
  let slotEls: Array<HTMLDivElement | null> = [];
  let zoneEls: Array<HTMLDivElement | null> = [];
  let pointerAxis: number | null = null;
  let magSpring: SpringState = createSpring(0, 28);
  let lastFrameMs = 0;
  let rafId = 0;
  let bounceTimer: ReturnType<typeof setTimeout> | null = null;

  const TRASH_PATH = "~/.local/share/Trash/files";
  let isVertical = $derived(dockPosition === "left" || dockPosition === "right");
  let labels = $derived(windowLabels(openWindows));

  let slots = $derived(dockSlots(
    buildDockEntries(dockApps, openAppSet, dockGrouped),
    minimizedWindows, openAppSet, viewportWidth, viewportHeight, isVertical,
  ));

  let fit = $derived(dockFit({
    viewportWidth, viewportHeight, isVertical,
    count: slots.length, seps: 1, chipReserve: 0,
  }));

  // A named v1 size can only lower the fitted base; "auto" is exactly the fit, so the
  // responsive behaviour and the viewport band are untouched.
  let base = $derived(dockIconPx(dockSize, fit.base));

  let dockOccluded = $derived.by(() => {
    if (dockVisibility !== "smart") return false;
    const seps = slots.filter((s) => s.kind === "sep").length;
    const dockLength = (slots.length - seps) * base + seps * SEP_W + GAP * Math.max(0, slots.length - 1) + 20;
    const footprint = computeDockFootprint({
      position: dockPosition,
      stageWidth: viewportWidth,
      stageHeight: Math.max(200, viewportHeight - MENUBAR_H),
      dockLength,
      dockThickness: base + 22,
    });
    return isDockOccludedByWindows(openWindows, footprint);
  });

  let isDockHidden = $derived.by(() => {
    if (dockVisibility === "always") return false;
    if (edgeRevealed || dockFocused || openGroupId !== null || previewAppId !== null) return false;
    return dockVisibility === "auto" || dockOccluded;
  });

  function applySlotSizes(sizes: readonly { size: number }[]) {
    for (let i = 0; i < slots.length; i += 1) {
      const slot = slots[i];
      if (!slot || slot.kind === "sep") continue;
      const dim = sizes[i]?.size ?? base;
      const slotNode = slotEls[i];
      const zoneNode = zoneEls[i];
      if (isVertical) {
        if (slotNode) {
          slotNode.style.width = `${base}px`;
          slotNode.style.height = `${dim}px`;
        }
        if (zoneNode) {
          zoneNode.style.width = `${dim}px`;
          zoneNode.style.height = `${dim}px`;
        }
      } else {
        if (slotNode) {
          slotNode.style.width = `${dim}px`;
          slotNode.style.height = `${base}px`;
        }
        if (zoneNode) {
          zoneNode.style.width = "";
          zoneNode.style.height = `${dim}px`;
        }
      }
    }
  }

  function stepMagnification(nowMs: number) {
    rafId = 0;
    if (!rowEl) return;
    const dt = lastFrameMs > 0 ? (nowMs - lastFrameMs) / 1000 : 1 / 60;
    lastFrameMs = nowMs;
    magSpring = stepSpring(magSpring, dt);

    const rect = rowEl.getBoundingClientRect();
    const localCursor = pointerAxis === null ? null : pointerAxis - (isVertical ? rect.top : rect.left);
    const slotInputs = slots.map((s) => ({ isSeparator: s.kind === "sep", restSize: s.kind === "sep" ? SEP_W : base }));
    const computed = magnifySlots(slotInputs, dockCursorForMagnify({
      enabled: dockMagnify,
      reducedMotion: prefersReducedMotion(),
      cramped: fit.cramped,
      cursor: localCursor,
    }), {
      gap: GAP,
      range: MAG_RANGE,
      maxScale: MAG_MAX_SCALE,
      amount: magSpring.value,
    });
    applySlotSizes(computed);

    if (!isSpringSettled(magSpring) && typeof requestAnimationFrame !== "undefined") {
      rafId = requestAnimationFrame(stepMagnification);
    } else {
      lastFrameMs = 0;
    }
  }

  function scheduleMagnification() {
    if (!rafId && typeof requestAnimationFrame !== "undefined") {
      rafId = requestAnimationFrame(stepMagnification);
    }
  }

  function handlePointerMove(event: PointerEvent) {
    if (event.pointerType !== "mouse" || fit.cramped) return;
    // No magnification work at all when the user turned it off or asked for less motion.
    if (!dockMagnify || prefersReducedMotion()) return;
    pointerAxis = isVertical ? event.clientY : event.clientX;
    magSpring = { ...magSpring, target: 1 };
    scheduleMagnification();
  }

  function handlePointerLeave() {
    pointerAxis = null;
    magSpring = { ...magSpring, target: 0 };
    scheduleMagnification();
    edgeRevealed = false;
  }

  function cancelPreviewClose() {
    if (previewCloseTimer !== null) {
      clearTimeout(previewCloseTimer);
      previewCloseTimer = null;
    }
  }

  function openAppPreview(appId: string) {
    cancelPreviewClose();
    if (openGroupId !== null) return;
    const wins = windowsForApp(openWindows, appId);
    if (wins.length > 0) {
      previewAppId = appId;
    }
  }

  function schedulePreviewClose() {
    cancelPreviewClose();
    previewCloseTimer = setTimeout(() => {
      previewAppId = null;
      previewCloseTimer = null;
    }, 180);
  }

  function closePopovers(restoreFocusKey?: string) {
    const focusKey = restoreFocusKey ?? openGroupId ?? previewAppId;
    openGroupId = null;
    previewAppId = null;
    cancelPreviewClose();
    if (focusKey) {
      triggerEls[focusKey]?.focus();
    }
  }

  function toggleGroup(id: string) {
    previewAppId = null;
    openGroupId = openGroupId === id ? null : id;
    if (openGroupId) void tick().then(() => {
      triggerEls[id]?.parentElement?.querySelector<HTMLButtonElement>(".dock-popover button")?.focus();
    });
  }

  function handleGroupAppClick(item: DockAppDef) {
    openGroupId = null;
    handleAppClick(item);
  }

  function markImageBroken(key: string) {
    brokenImages = { ...brokenImages, [key]: true };
  }

  function handleAppClick(item: DockAppDef) {
    openGroupId = null;
    previewAppId = null;
    triggerBounce(item.app);
    if (onFocusOrOpenApp) {
      onFocusOrOpenApp(item);
      return;
    }
    onOpenApp(item.app, item.title, item.payload, item.multi);
  }

  function handlePlainClick(id: "launchpad" | "mission-control" | "trash") {
    openGroupId = null;
    previewAppId = null;
    if (id === "launchpad") {
      triggerBounce("launchpad");
      onLaunchpad();
    } else if (id === "mission-control") {
      triggerBounce("mission-control");
      onMissionControl();
    } else {
      openTrash();
    }
  }

  function openTrash() {
    if (onTrash) {
      onTrash();
      return;
    }
    showTrashToast();
    onOpenApp("files", "Files", TRASH_PATH, true);
  }

  function showTrashToast() {
    if (trashToastTimer !== null) clearTimeout(trashToastTimer);
    trashToast = {
      title: "Trash",
      detail: `Opening ${TRASH_PATH}. Items stay until the host cleanup runs.`,
    };
    trashToastTimer = setTimeout(() => {
      trashToast = null;
      trashToastTimer = null;
    }, 4200);
  }

  function prefersReducedMotion(): boolean {
    if (typeof window === "undefined") return true;
    return (
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
      || document.documentElement.dataset.reducedMotion === "true"
    );
  }

  function triggerBounce(key: string) {
    if (prefersReducedMotion()) return;
    if (bounceTimer !== null) clearTimeout(bounceTimer);
    bounceKey = key;
    bounceSeq += 1;
    bounceTimer = setTimeout(() => {
      bounceKey = null;
      bounceTimer = null;
    }, BOUNCE_MS);
  }

  function handleContextMenu(event: MouseEvent, item: DockAppDef) {
    if (!onAppContextMenu) return;
    event.preventDefault();
    onAppContextMenu(event, item);
  }

  $effect(() => {
    if (typeof window === "undefined") return;
    const onResize = () => {
      viewportWidth = window.innerWidth;
      viewportHeight = shellEl?.closest(".workspace")?.clientHeight ?? window.innerHeight;
      pointerAxis = null;
      magSpring = createSpring(0, 28);
      applySlotSizes([]);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && (openGroupId !== null || previewAppId !== null)) {
        event.preventDefault();
        closePopovers();
      }
    };
    const onDocPointerDown = (event: PointerEvent) => {
      if (openGroupId === null && previewAppId === null) return;
      if (shellEl && !shellEl.contains(event.target as Node)) {
        openGroupId = null;
        previewAppId = null;
      }
    };
    const workspace = shellEl?.closest(".workspace");
    const observer = new ResizeObserver(onResize);
    if (workspace) observer.observe(workspace);
    window.addEventListener("resize", onResize, { passive: true });
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerdown", onDocPointerDown);
    return () => {
      window.removeEventListener("resize", onResize);
      observer.disconnect();
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerdown", onDocPointerDown);
      if (rafId) {
        cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (bounceTimer !== null) {
        clearTimeout(bounceTimer);
        bounceTimer = null;
      }
      if (trashToastTimer !== null) {
        clearTimeout(trashToastTimer);
        trashToastTimer = null;
      }
      cancelPreviewClose();
    };
  });

  $effect(() => {
    if (openGroupId && !slots.some(slot => "id" in slot && slot.id === openGroupId)) openGroupId = null;
    void base;
    void fit.base;
    void fit.cramped;
    void isVertical;
    if (pointerAxis !== null) {
      scheduleMagnification();
    } else {
      applySlotSizes([]);
    }
  });
</script>

{#if dockVisibility !== "always"}
  <div
    class="dock-reveal-edge"
    data-dock-reveal-edge={dockPosition}
    aria-hidden="true"
    onpointerenter={() => { edgeRevealed = true; }}
  ></div>
{/if}

<div
  class="dock-shell macos-dock-shell"
  class:is-vertical={isVertical}
  class:pos-left={dockPosition === "left"}
  class:pos-right={dockPosition === "right"}
  class:is-hidden={isDockHidden}
  data-dock-position={dockPosition}
  data-dock-visibility={dockVisibility}
  data-dock-hidden={isDockHidden ? "true" : "false"}
  bind:this={shellEl}
  onfocusin={() => { dockFocused = true; }}
  onfocusout={(e) => {
    if (!shellEl?.contains(e.relatedTarget as Node | null)) dockFocused = false;
  }}
>
  <div class="dock-scroll-wrap">
    <nav
      class="app-dock macos-dock"
      class:vertical={isVertical}
      aria-label="Workspace apps"
      bind:this={rowEl}
      style:gap={`${GAP}px`}
      onpointerenter={() => { edgeRevealed = true; }}
      onpointermove={handlePointerMove}
      onpointerleave={handlePointerLeave}
    >
      {#each slots as slot, i (slot.kind === "app" ? slot.item.app : slot.kind === "group" ? slot.id : slot.kind === "sep" ? slot.key : slot.id)}
        {#if slot.kind === "sep"}
          <div
            class="dock-sep"
            style:width={isVertical ? `${base}px` : `${SEP_W}px`}
            style:height={isVertical ? `${SEP_W}px` : undefined}
            aria-hidden="true"
          >
            <span class="dock-sep-line"></span>
          </div>
        {:else if slot.kind === "group"}
          {@const groupOpen = openGroupId === slot.id}
          <div
            class="dock-slot"
            bind:this={slotEls[i]}
            style:width={`${base}px`}
            style:height={`${base}px`}
          >
            <div
              class="dock-zone"
              bind:this={zoneEls[i]}
              style:height={`${base}px`}
            >
              {#if !groupOpen}
                <span class="dock-tooltip" aria-hidden="true">{slot.label} ({slot.items.length})</span>
              {/if}
              <button
                type="button"
                class="macos-dock-btn"
                bind:this={triggerEls[slot.id]}
                aria-label={`${slot.label} folder (${slot.items.length} apps)`}
                aria-expanded={groupOpen}
                aria-haspopup="dialog"
                title={slot.label}
                onclick={() => toggleGroup(slot.id)}
              >
                <span class="macos-icon-squircle dock-folder-squircle" aria-hidden="true">
                  <span class="dock-folder-grid">
                    {#each slot.items.slice(0, 4) as member (member.app)}
                      <span class="dock-folder-mini">
                        <AppSquircleIcon app={member.app} />
                      </span>
                    {/each}
                  </span>
                </span>
              </button>
              {#if slot.hasRunning}
                <span class="macos-running-dot" aria-hidden="true"></span>
              {/if}
              {#if groupOpen}
                <div
                  class="dock-popover dock-group-popover"
                  use:keepDockPopoverVisible
                  role="dialog"
                  tabindex="-1"
                  aria-label={`${slot.label} apps`}
                >
                  <div class="dock-popover-head">
                    <span class="dock-popover-title">{slot.label}</span>
                    <button
                      type="button"
                      class="dock-popover-close"
                      aria-label={`Close ${slot.label} folder`}
                      onclick={() => closePopovers(slot.id)}
                    >
                      Close
                    </button>
                  </div>
                  <div class="dock-group-items">
                    {#each slot.items as member (member.app)}
                      {@const memberRunning = openAppSet.has(member.app)}
                      <button
                        type="button"
                        class="dock-group-app-btn"
                        title={member.title}
                        onclick={() => handleGroupAppClick(member)}
                        oncontextmenu={(e) => handleContextMenu(e, member)}
                      >
                        <span class="dock-group-app-icon">
                          <AppSquircleIcon app={member.app} />
                        </span>
                        <span class="dock-group-app-label">{member.title}</span>
                        {#if memberRunning}
                          <span class="dock-group-running-pill">Open</span>
                        {/if}
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>
          </div>
        {:else if slot.kind === "windows"}
          {@const win = slot.windows[0]}
          {@const stack = slot.windows.length > 1}
          {@const expanded = openGroupId === slot.id}
          {@const label = stack ? `${slot.windows.length} minimized windows` : `Restore ${labels.get(win.id) ?? win.title}`}
          <div class="dock-slot" bind:this={slotEls[i]} style:width={`${base}px`} style:height={`${base}px`}>
            <div class="dock-zone" bind:this={zoneEls[i]} style:height={`${base}px`}>
              {#if !expanded}
                <span class="dock-tooltip" aria-hidden="true">{label}</span>
              {/if}
              <button
                type="button"
                class="macos-dock-btn"
                class:minimized-chip={!stack}
                data-dock-windows={slot.windows.map(item => item.id).join(" ")}
                bind:this={triggerEls[slot.id]}
                title={label}
                aria-label={label}
                aria-expanded={stack ? expanded : undefined}
                aria-haspopup={stack ? "dialog" : undefined}
                onclick={() => {
                  if (stack) toggleGroup(slot.id);
                  else {
                    openGroupId = null;
                    onRestoreWindow(win.id);
                  }
                }}
              >
                <span class="dock-window-preview" class:stacked={stack} aria-hidden="true">
                  <span class="dock-window-icon"><AppSquircleIcon app={win.app} /></span>
                  {#if stack}<span class="dock-stack-count">{slot.windows.length}</span>{/if}
                </span>
              </button>
              {#if expanded}
                <div class="dock-popover dock-window-stack" use:keepDockPopoverVisible role="dialog" aria-label="Minimized windows">
                  <div class="dock-popover-head">
                    <span class="dock-popover-title">Minimized windows</span>
                    <button type="button" class="dock-popover-close" onclick={() => closePopovers(slot.id)}>Close</button>
                  </div>
                  <div class="dock-win-list">
                    {#each slot.windows as item (item.id)}
                      <button
                        type="button"
                        class="dock-win-focus"
                        aria-label={`Restore ${labels.get(item.id) ?? item.title}`}
                        onclick={() => { openGroupId = null; onRestoreWindow(item.id); }}
                      >
                        <span class="dock-group-app-icon"><AppSquircleIcon app={item.app} /></span>
                        {labels.get(item.id) ?? item.title}
                      </button>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>
          </div>
        {:else if slot.kind === "app"}
          {@const running = openAppSet.has(slot.item.app)}
          {@const appWins = running ? windowsForApp(openWindows, slot.item.app) : []}
          {@const showPreview = previewAppId === slot.item.app && appWins.length > 0}
          <div
            class="dock-slot"
            bind:this={slotEls[i]}
            style:width={`${base}px`}
            style:height={`${base}px`}
          >
            <div
              class="dock-zone"
              class:bouncing={bounceKey === slot.item.app}
              data-bounce={bounceKey === slot.item.app ? bounceSeq : undefined}
              bind:this={zoneEls[i]}
              style:height={`${base}px`}
            >
              {#if !showPreview}
                <span class="dock-tooltip" aria-hidden="true">{slot.item.title}</span>
              {/if}
              <button
                type="button"
                class="macos-dock-btn"
                bind:this={triggerEls[slot.item.app]}
                aria-label={slot.item.label}
                title={slot.item.title}
                onpointerenter={() => openAppPreview(slot.item.app)}
                onkeydown={(event) => {
                  if (event.key !== "ArrowUp" || !running) return;
                  event.preventDefault();
                  openAppPreview(slot.item.app);
                  void tick().then(() => triggerEls[slot.item.app]?.parentElement?.querySelector<HTMLButtonElement>(".dock-win-focus")?.focus());
                }}
                onpointerleave={schedulePreviewClose}
                onclick={() => handleAppClick(slot.item)}
                oncontextmenu={(e) => handleContextMenu(e, slot.item)}
              >
                <span class="macos-icon-squircle">
                  <AppSquircleIcon app={slot.item.app} />
                </span>
              </button>
              {#if running}
                <span class="macos-running-dot" aria-hidden="true"></span>
              {/if}
              {#if showPreview}
                <div
                  class="dock-popover dock-windows-popover"
                  use:keepDockPopoverVisible
                  role="dialog"
                  tabindex="-1"
                  aria-label={`${slot.item.title} open windows`}
                  onpointerenter={cancelPreviewClose}
                  onpointerleave={schedulePreviewClose}
                >
                  <div class="dock-popover-head">
                    <span class="dock-popover-title">{slot.item.title}</span>
                    {#if slot.item.multi}
                      <button
                        type="button"
                        class="dock-popover-action"
                        onclick={() => {
                          previewAppId = null;
                          onOpenApp(slot.item.app, slot.item.title, slot.item.payload, true);
                        }}
                      >
                        New window
                      </button>
                    {/if}
                  </div>
                  <div class="dock-win-list">
                    {#each appWins as win (win.id)}
                      <div class="dock-win-row">
                        <button
                          type="button"
                          class="dock-win-focus"
                          onclick={() => {
                            previewAppId = null;
                            if (onFocusWindow) onFocusWindow(win.id);
                            else onRestoreWindow(win.id);
                          }}
                        >
                          <span class="dock-win-title">{labels.get(win.id)}</span>
                          {#if win.minimized}
                            <span class="dock-win-badge">Minimized</span>
                          {/if}
                        </button>
                        {#if onCloseWindow}
                          <button
                            type="button"
                            class="dock-win-close"
                            aria-label={`Close ${labels.get(win.id)}`}
                            onclick={() => onCloseWindow(win.id)}
                          >
                            ×
                          </button>
                        {/if}
                      </div>
                    {/each}
                  </div>
                </div>
              {/if}
            </div>
          </div>
        {:else}
          {@const showPlainImg = Boolean(slot.image) && !brokenImages[slot.id]}
          <div
            class="dock-slot"
            bind:this={slotEls[i]}
            style:width={`${base}px`}
            style:height={`${base}px`}
          >
            <div
              class="dock-zone"
              class:bouncing={bounceKey === slot.id}
              bind:this={zoneEls[i]}
              style:height={`${base}px`}
            >
              <span class="dock-tooltip" aria-hidden="true">{slot.label}</span>
              <button
                type="button"
                class="macos-dock-btn"
                aria-label={slot.label}
                title={slot.label}
                onclick={() => handlePlainClick(slot.id)}
              >
                <span
                  class="macos-icon-squircle"
                  class:trash-squircle={slot.id === "trash"}
                  style:background={slot.id === "launchpad"
                    ? "linear-gradient(135deg, #0ea5e9, #6366f1, #ec4899)"
                    : slot.id === "mission-control"
                      ? "linear-gradient(135deg, #1d4ed8, #0f172a)"
                      : "#e9e9ee"}
                  aria-hidden="true"
                >
                  {#if showPlainImg && slot.image}
                    <img
                      src={slot.image}
                      alt=""
                      loading="lazy"
                      draggable="false"
                      onerror={() => markImageBroken(slot.id)}
                    />
                  {:else if slot.id === "launchpad"}
                    <svg viewBox="0 0 24 24" class="system-glyph" fill="currentColor">
                      <rect x="3" y="3" width="4.5" height="4.5" rx="1.2" />
                      <rect x="9.75" y="3" width="4.5" height="4.5" rx="1.2" />
                      <rect x="16.5" y="3" width="4.5" height="4.5" rx="1.2" />
                      <rect x="3" y="9.75" width="4.5" height="4.5" rx="1.2" />
                      <rect x="9.75" y="9.75" width="4.5" height="4.5" rx="1.2" />
                      <rect x="16.5" y="9.75" width="4.5" height="4.5" rx="1.2" />
                      <rect x="3" y="16.5" width="4.5" height="4.5" rx="1.2" />
                      <rect x="9.75" y="16.5" width="4.5" height="4.5" rx="1.2" />
                      <rect x="16.5" y="16.5" width="4.5" height="4.5" rx="1.2" />
                    </svg>
                  {:else if slot.id === "mission-control"}
                    <svg viewBox="0 0 24 24" class="system-glyph" fill="none" stroke="currentColor" stroke-width="1.8">
                      <rect x="3" y="4" width="8" height="6" rx="1.5" />
                      <rect x="13" y="4" width="8" height="8" rx="1.5" />
                      <rect x="4" y="13" width="11" height="7" rx="1.5" />
                    </svg>
                  {:else}
                    <svg viewBox="0 0 60 60" class="trash-glyph" fill="none" stroke="#7c7c85" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
                      <path d="M18 22h24M25 22v-2.5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2V22M21 22l1.6 18a2.4 2.4 0 0 0 2.4 2.2h10a2.4 2.4 0 0 0 2.4-2.2L41 22" />
                    </svg>
                  {/if}
                </span>
              </button>
            </div>
          </div>
        {/if}
      {/each}

    </nav>
    {#if trashToast}
      <div class="dock-toast" role="status">
        <strong>{trashToast.title}</strong>
        <span>{trashToast.detail}</span>
      </div>
    {/if}
  </div>
</div>

<style>
  .dock-reveal-edge {
    position: fixed;
    z-index: 8045;
    pointer-events: auto;
  }

  .dock-reveal-edge[data-dock-reveal-edge="bottom"] {
    left: 0;
    right: 0;
    bottom: 0;
    height: 10px;
  }

  .dock-reveal-edge[data-dock-reveal-edge="left"] {
    top: 26px;
    bottom: 0;
    left: 0;
    width: 10px;
  }

  .dock-reveal-edge[data-dock-reveal-edge="right"] {
    top: 26px;
    bottom: 0;
    right: 0;
    width: 10px;
  }

  .macos-dock-shell {
    position: sticky;
    bottom: max(8px, env(safe-area-inset-bottom));
    z-index: 8050;
    display: flex;
    justify-content: center;
    padding: 0 8px 8px;
    pointer-events: none;
    max-width: 100%;
    transition: transform 220ms cubic-bezier(0.32, 0.72, 0, 1), opacity 180ms ease;
  }

  .macos-dock-shell.is-vertical {
    position: fixed;
    top: calc(100dvh - var(--mso-visual-vh, 100dvh) + 26px);
    bottom: 0;
    align-items: center;
    padding: 8px;
  }

  .macos-dock-shell.pos-left {
    left: max(6px, env(safe-area-inset-left));
    right: auto;
  }

  .macos-dock-shell.pos-right {
    right: max(6px, env(safe-area-inset-right));
    left: auto;
  }

  .macos-dock-shell.is-hidden {
    opacity: 0;
    transform: translateY(calc(100% + 16px));
  }

  .macos-dock-shell.is-hidden.pos-left {
    transform: translateX(calc(-100% - 16px));
  }

  .macos-dock-shell.is-hidden.pos-right {
    transform: translateX(calc(100% + 16px));
  }

  .macos-dock-shell.is-hidden .macos-dock.app-dock {
    pointer-events: none;
  }

  .macos-dock.vertical {
    flex-direction: column;
    align-items: center;
    padding: 10px 7px;
  }

  .macos-dock.vertical .dock-sep-line {
    width: 34px;
    height: 0.5px;
    margin: 3px 0;
  }

  .pos-left .dock-tooltip {
    bottom: auto;
    left: calc(100% + 12px);
    top: 50%;
    transform: translateY(-50%) translateX(-4px);
  }

  .pos-left .dock-zone:hover .dock-tooltip,
  .pos-left .dock-zone:focus-within .dock-tooltip {
    transform: translateY(-50%) translateX(0);
  }

  .pos-right .dock-tooltip {
    bottom: auto;
    left: auto;
    right: calc(100% + 12px);
    top: 50%;
    transform: translateY(-50%) translateX(4px);
  }

  .pos-right .dock-zone:hover .dock-tooltip,
  .pos-right .dock-zone:focus-within .dock-tooltip {
    transform: translateY(-50%) translateX(0);
  }

  .pos-left .macos-running-dot {
    bottom: auto;
    left: -6px;
    top: 50%;
    transform: translateY(-50%);
  }

  .pos-right .macos-running-dot {
    bottom: auto;
    left: auto;
    right: -6px;
    top: 50%;
    transform: translateY(-50%);
  }

  .dock-scroll-wrap {
    display: contents;
  }

  .macos-dock.app-dock {
    pointer-events: auto;
    display: flex;
    align-items: flex-end;
    flex-wrap: nowrap;
    overflow: visible;
    max-width: none;
    padding: 7px 10px;
    border-radius: 22px;
    background: var(--glass-bg, rgba(252, 252, 254, 0.62));
    border: 0.5px solid var(--glass-stroke, rgba(255, 255, 255, 0.7));
    box-shadow:
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.95)),
      0 14px 44px var(--glass-shadow, rgba(0, 0, 0, 0.18));
    -webkit-backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .macos-dock.app-dock {
      background: var(--glass-bg, rgba(44, 44, 50, 0.55));
      border-color: var(--glass-stroke, rgba(255, 255, 255, 0.14));
      box-shadow:
        inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2)),
        0 14px 44px var(--glass-shadow, rgba(0, 0, 0, 0.55));
    }
  }

  :global(:root[data-theme="dark"]) .macos-dock.app-dock {
    background: var(--glass-bg, rgba(44, 44, 50, 0.55));
    border-color: var(--glass-stroke, rgba(255, 255, 255, 0.14));
    box-shadow:
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2)),
      0 14px 44px var(--glass-shadow, rgba(0, 0, 0, 0.55));
  }

  .dock-sep {
    display: flex;
    align-items: center;
    justify-content: center;
    align-self: center;
    flex-shrink: 0;
  }

  .dock-sep-line {
    width: 0.5px;
    height: 46px;
    margin: 0 3px;
    background: var(--sep, rgba(60, 60, 67, 0.16));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .dock-sep-line {
      background: var(--sep, rgba(255, 255, 255, 0.1));
    }
  }

  :global(:root[data-theme="dark"]) .dock-sep-line {
    background: var(--sep, rgba(255, 255, 255, 0.1));
  }

  @keyframes bounceUp {
    0% {
      transform: translateY(0) scale(1);
    }
    30% {
      transform: translateY(-42%) scale(1.06);
    }
    55% {
      transform: translateY(0) scale(0.97);
    }
    75% {
      transform: translateY(-16%) scale(1.02);
    }
    100% {
      transform: translateY(0) scale(1);
    }
  }

  .dock-zone.bouncing {
    transform-origin: 50% 100%;
    animation: bounceUp 520ms cubic-bezier(0.28, 0.84, 0.42, 1);
  }

  .dock-slot {
    position: relative;
    flex: 0 0 auto;
    transition: width 160ms cubic-bezier(0.3, 0.9, 0.3, 1);
  }

  .dock-zone {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: height 160ms cubic-bezier(0.3, 0.9, 0.3, 1);
  }

  .dock-tooltip {
    max-width: min(15rem, 44vw);
    overflow: hidden;
    text-overflow: ellipsis;
    pointer-events: none;
    position: absolute;
    bottom: calc(100% + 12px);
    left: 50%;
    transform: translateX(-50%) translateY(4px);
    opacity: 0;
    visibility: hidden;
    white-space: nowrap;
    padding: 4px 10px;
    border-radius: 7px;
    font-size: 12px;
    font-weight: 500;
    color: var(--label, #1c1c1e);
    background: var(--glass-bg, rgba(252, 252, 254, 0.78));
    border: 0.5px solid var(--glass-stroke, rgba(255, 255, 255, 0.7));
    box-shadow:
      0 8px 24px var(--glass-shadow, rgba(0, 0, 0, 0.18)),
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.95));
    -webkit-backdrop-filter: blur(22px) saturate(180%);
    backdrop-filter: blur(22px) saturate(180%);
    transition: opacity 130ms ease, transform 130ms ease, visibility 130ms ease;
    z-index: 20;
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .dock-tooltip {
      color: var(--label, #ffffff);
      background: var(--glass-bg, rgba(44, 44, 50, 0.76));
      border-color: var(--glass-stroke, rgba(255, 255, 255, 0.14));
      box-shadow:
        0 8px 24px var(--glass-shadow, rgba(0, 0, 0, 0.55)),
        inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2));
    }
  }

  :global(:root[data-theme="dark"]) .dock-tooltip {
    color: var(--label, #ffffff);
    background: var(--glass-bg, rgba(44, 44, 50, 0.76));
    border-color: var(--glass-stroke, rgba(255, 255, 255, 0.14));
    box-shadow:
      0 8px 24px var(--glass-shadow, rgba(0, 0, 0, 0.55)),
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2));
  }

  .dock-zone:hover .dock-tooltip,
  .dock-zone:focus-within .dock-tooltip {
    opacity: 1;
    visibility: visible;
    transform: translateX(-50%) translateY(0);
  }

  .macos-dock-btn {
    width: 100%;
    height: 100%;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 23%;
    background: transparent;
    display: block;
    filter: drop-shadow(0 3px 6px rgba(0, 0, 0, 0.28));
    transition: transform var(--durF, 0.2s) cubic-bezier(0.3, 0.9, 0.3, 1);
  }

  .dock-zone:hover .macos-dock-btn {
    transform: translateY(-6px);
  }

  .macos-dock-btn:active {
    transform: translateY(-2px) scale(0.94);
  }

  .macos-icon-squircle {
    width: 100%;
    height: 100%;
    border-radius: 23%;
    overflow: hidden;
    display: grid;
    place-items: center;
    box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.28);
  }

  .trash-squircle {
    box-shadow: inset 0 0.5px 0 rgba(255, 255, 255, 0.6);
  }

  .macos-icon-squircle img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .system-glyph {
    width: 58%;
    height: 58%;
    color: #ffffff;
  }

  .trash-glyph {
    width: 100%;
    height: 100%;
    display: block;
  }

  .macos-running-dot {
    position: absolute;
    bottom: -6px;
    left: 50%;
    transform: translateX(-50%);
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: var(--label2, rgba(60, 60, 67, 0.6));
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .macos-running-dot {
      background: var(--label2, rgba(235, 235, 245, 0.6));
    }
  }

  :global(:root[data-theme="dark"]) .macos-running-dot {
    background: var(--label2, rgba(235, 235, 245, 0.6));
  }

  .dock-window-preview {
    position: relative;
    display: grid;
    place-items: center;
    height: 76%;
    border-radius: 16% / 21%;
    border: 1px solid var(--border);
    background: var(--panel-solid);
    box-shadow: inset 0 5px var(--fill);
  }

  .dock-window-preview.stacked {
    box-shadow: inset 0 5px var(--fill), 0 -3px var(--muted), 0 -5px var(--surface);
  }

  .dock-window-icon {
    width: 58%;
    aspect-ratio: 1;
    margin-top: 6%;
    border-radius: 22%;
  }

  .dock-stack-count {
    position: absolute;
    right: -4px;
    bottom: -4px;
    min-width: 1.5em;
    border-radius: 1em;
    background: var(--accent);
    color: var(--accent-text);
    font: 600 0.75rem/1.5 var(--font-sans);
  }

  .dock-window-stack {
    width: min(17rem, calc(100vw - 6rem));
  }

  .dock-window-stack .dock-win-focus {
    min-height: 44px;
    overflow-wrap: anywhere;
  }

  .dock-toast {
    position: fixed;
    left: 50%;
    bottom: calc(env(safe-area-inset-bottom) + 88px);
    transform: translateX(-50%);
    z-index: 40;
    display: grid;
    gap: 2px;
    min-width: 220px;
    max-width: min(26rem, calc(100vw - 2rem));
    padding: 9px 13px;
    border-radius: 14px;
    font-size: 12px;
    line-height: 1.3;
    text-align: left;
    color: var(--label, #1c1c1e);
    background: var(--glass-bg, rgba(252, 252, 254, 0.82));
    border: 0.5px solid var(--glass-stroke, rgba(255, 255, 255, 0.7));
    box-shadow:
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.95)),
      0 14px 40px var(--glass-shadow, rgba(0, 0, 0, 0.18));
    -webkit-backdrop-filter: blur(24px) saturate(180%);
    backdrop-filter: blur(24px) saturate(180%);
    pointer-events: none;
    animation: trashIn 0.24s cubic-bezier(0.32, 0.72, 0, 1);
  }

  .dock-toast strong {
    font-size: 12.5px;
    font-weight: 600;
  }

  .dock-toast span {
    color: var(--label2, rgba(60, 60, 67, 0.72));
    overflow-wrap: anywhere;
  }

  @keyframes trashIn {
    from {
      opacity: 0;
      transform: translateX(-50%) translateY(6px);
    }
    to {
      opacity: 1;
      transform: translateX(-50%) translateY(0);
    }
  }

  @media (prefers-color-scheme: dark) {
    :global(:root:not([data-theme="light"])) .dock-toast {
      color: var(--label, #ffffff);
      background: var(--glass-bg, rgba(44, 44, 50, 0.82));
      border-color: var(--glass-stroke, rgba(255, 255, 255, 0.14));
      box-shadow:
        inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2)),
        0 14px 40px var(--glass-shadow, rgba(0, 0, 0, 0.55));
    }
    :global(:root:not([data-theme="light"])) .dock-toast span {
      color: var(--label2, rgba(235, 235, 245, 0.72));
    }
  }

  :global(:root[data-theme="dark"]) .dock-toast {
    color: var(--label, #ffffff);
    background: var(--glass-bg, rgba(44, 44, 50, 0.82));
    border-color: var(--glass-stroke, rgba(255, 255, 255, 0.14));
    box-shadow:
      inset 0 0.5px 0 var(--glass-hi, rgba(255, 255, 255, 0.2)),
      0 14px 40px var(--glass-shadow, rgba(0, 0, 0, 0.55));
  }

  :global(:root[data-theme="dark"]) .dock-toast span {
    color: var(--label2, rgba(235, 235, 245, 0.72));
  }

  .dock-folder-squircle {
    background: var(--panel-solid, #ffffff);
    border: 0.5px solid var(--border, rgba(60, 60, 67, 0.2));
    padding: 4px;
  }

  .dock-folder-grid {
    width: 100%;
    height: 100%;
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    grid-template-rows: repeat(2, 1fr);
    gap: 2px;
  }

  .dock-folder-mini {
    border-radius: 26%;
    overflow: hidden;
    display: grid;
    place-items: center;
  }

  .dock-popover {
    max-height: calc(100dvh - 9rem);
    overflow-y: auto;
    position: absolute;
    bottom: calc(100% + 14px);
    left: 50%;
    transform: translateX(-50%);
    z-index: 30;
    min-width: min(16rem, calc(100vw - 6rem));
    max-width: min(20rem, calc(100vw - 24px));
    padding: 8px;
    border-radius: 12px;
    background: var(--panel-solid, #ffffff);
    color: var(--text, #1c1c1e);
    border: 1px solid var(--border, rgba(60, 60, 67, 0.16));
    box-shadow: var(--shadow-pop);
    display: grid;
    gap: 6px;
    text-align: left;
  }

  .pos-left .dock-popover {
    bottom: auto;
    left: calc(100% + 14px);
    top: 50%;
    transform: translateY(-50%);
  }

  .pos-right .dock-popover {
    bottom: auto;
    left: auto;
    right: calc(100% + 14px);
    top: 50%;
    transform: translateY(-50%);
  }

  .dock-popover-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 0 2px;
  }

  .dock-popover-title {
    font-size: 12px;
    font-weight: 600;
    color: var(--text, #1c1c1e);
  }

  .dock-popover-close,
  .dock-popover-action {
    min-height: 24px;
    padding: 2px 8px;
    border-radius: 6px;
    border: 1px solid var(--border, rgba(60, 60, 67, 0.16));
    background: var(--surface, #f2f2f7);
    color: var(--text, #1c1c1e);
    font-size: 11px;
    font-weight: 600;
    cursor: pointer;
  }

  .dock-popover-action {
    background: var(--accent, #1f6df0);
    color: var(--accent-text, #ffffff);
    border-color: transparent;
  }

  .dock-group-items {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 4px;
    max-height: 240px;
    overflow-y: auto;
  }

  .dock-group-app-btn {
    display: flex;
    align-items: center;
    gap: 6px;
    min-height: 32px;
    padding: 4px 6px;
    border: 0;
    border-radius: 8px;
    background: transparent;
    color: var(--text, #1c1c1e);
    font-size: 12px;
    text-align: left;
    cursor: pointer;
  }

  .dock-group-app-btn:hover,
  .dock-group-app-btn:focus-visible {
    background: var(--surface, #f2f2f7);
  }

  .dock-group-app-icon {
    width: 22px;
    height: 22px;
    border-radius: 6px;
    overflow: hidden;
    display: grid;
    place-items: center;
    flex-shrink: 0;
  }

  .dock-group-app-label {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dock-group-running-pill {
    margin-left: auto;
    font-size: 10px;
    font-weight: 600;
    color: var(--muted);
  }

  .dock-win-list {
    display: grid;
    gap: 3px;
    max-height: 200px;
    overflow-y: auto;
  }

  .dock-win-row {
    display: flex;
    align-items: center;
    gap: 4px;
  }

  .dock-win-focus {
    flex: 1 1 auto;
    min-width: 0;
    min-height: 28px;
    padding: 4px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--text, #1c1c1e);
    font-size: 12px;
    display: flex;
    align-items: center;
    gap: 6px;
    text-align: left;
    cursor: pointer;
  }

  .dock-win-focus:hover,
  .dock-win-focus:focus-visible {
    background: var(--surface, #f2f2f7);
  }

  .dock-win-title {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .dock-win-badge {
    margin-left: auto;
    font-size: 10px;
    color: var(--muted, #52525b);
  }

  .dock-win-close {
    width: 24px;
    height: 24px;
    min-height: 24px;
    padding: 0;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: var(--muted, #52525b);
    font-size: 14px;
    line-height: 1;
    cursor: pointer;
  }

  .dock-win-close:hover,
  .dock-win-close:focus-visible {
    background: var(--danger-bg, rgba(215, 0, 21, 0.12));
    color: var(--danger, #d70015);
  }

  :global(:root[data-reduced-motion="true"]) .macos-dock-shell {
    transition: none;
  }

  :global(:root[data-reduced-motion="true"]) .dock-zone:hover .macos-dock-btn {
    transform: none;
  }

  :global(:root[data-reduced-motion="true"]) .dock-zone.bouncing {
    animation: none;
  }

  @media (prefers-reduced-motion: reduce) {
    .macos-dock-shell,
    .dock-slot,
    .dock-zone,
    .dock-tooltip,
    .macos-dock-btn {
      transition: none;
    }

    .dock-zone:hover .macos-dock-btn {
      transform: none;
    }

    .dock-zone.bouncing {
      animation: none;
    }

    .dock-toast {
      animation: none;
    }
  }
</style>
