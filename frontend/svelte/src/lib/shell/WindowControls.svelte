<script lang="ts">
  import { tick } from "svelte";
  import SnapLayoutMenu from "./SnapLayoutMenu.svelte";
  import type { ChromeProfile } from "./chrome-profile.ts";
  import type { SnapZone, WindowState } from "./window-store";

  let {
    win,
    floating,
    locked,
    chrome,
    open = $bindable(false),
    onMinimize,
    onMaximize,
    onClose,
    onSnap,
  }: {
    win: WindowState;
    floating: boolean;
    locked: boolean;
    chrome: ChromeProfile;
    open?: boolean;
    onMinimize: (id: string) => void;
    onMaximize: (id: string) => void;
    onClose: (id: string) => void;
    onSnap: (zone: SnapZone) => void;
  } = $props();

  let controlsEl = $state<HTMLElement | null>(null);
  let maximizeButton = $state<HTMLButtonElement>();
  let closeTimer: ReturnType<typeof setTimeout> | null = null;

  function stopFocus(event: PointerEvent) {
    event.stopPropagation();
  }

  function clearTimer() {
    if (closeTimer !== null) {
      clearTimeout(closeTimer);
      closeTimer = null;
    }
  }

  async function handleSnapKey(event: KeyboardEvent) {
    if (!floating || locked || (event.key !== "ArrowDown" && event.key !== "ArrowUp")) return;
    event.preventDefault();
    event.stopPropagation();
    openSnapMenu();
    await tick();
    const items = controlsEl?.querySelectorAll<HTMLButtonElement>("[data-snap-option]");
    if (items?.length) items[event.key === "ArrowUp" ? items.length - 1 : 0]?.focus();
  }

  function openSnapMenu() {
    if (!floating || locked) return;
    clearTimer();
    open = true;
  }

  function scheduleSnapMenuClose() {
    clearTimer();
    closeTimer = setTimeout(() => {
      if (!controlsEl?.querySelector(".snap-popover:focus-within")) open = false;
      closeTimer = null;
    }, 150);
  }

  function closeSnapMenu() {
    clearTimer();
    open = false;
  }

  $effect(() => {
    if (!open) clearTimer();
  });

  $effect(() => () => clearTimer());
</script>

<div class="win-controls" bind:this={controlsEl}>
  <button
    type="button"
    class="win-btn win-btn-min"
    aria-label={`Minimize ${win.title}`}
    onpointerdown={stopFocus}
    onclick={() => onMinimize(win.id)}
  >
    <svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
      <path d="M1.5 5h7" />
    </svg>
  </button>

  <div
    class="win-max-wrap"
    role="none"
    onpointerenter={(event) => { if (event.pointerType !== "touch") openSnapMenu(); }}
    onpointerleave={scheduleSnapMenuClose}
  >
    <button
      type="button"
      bind:this={maximizeButton}
      class="win-btn win-btn-max"
      aria-haspopup={floating ? "menu" : undefined}
      aria-expanded={floating ? open : undefined}
      aria-keyshortcuts={floating ? "ArrowDown ArrowUp" : undefined}
      title={floating ? "Press Down Arrow for snap layouts" : undefined}
      onkeydown={handleSnapKey}
      aria-label={win.maximized ? `Restore ${win.title}` : `Maximize ${win.title}`}
      aria-pressed={win.maximized}
      onpointerdown={stopFocus}
      onclick={() => { closeSnapMenu(); onMaximize(win.id); }}
    >
      {#if win.maximized}
        <svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">
          <rect x="1.2" y="2.8" width="5.5" height="5.5" rx="0.6" />
          <path d="M3.2 2.8V1.6c0-.3.3-.6.6-.6h4.6c.3 0 .6.3.6.6v4.6c0 .3-.3.6-.6.6H7.2" />
        </svg>
      {:else}
        <svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.2" aria-hidden="true">
          <rect x="1.5" y="1.5" width="7" height="7" rx="0.7" />
        </svg>
      {/if}
    </button>

    {#if floating && open && maximizeButton}
      <SnapLayoutMenu anchor={maximizeButton} title={win.title} alignLeft={chrome === "macos"}
        onClose={closeSnapMenu} {onSnap} />
    {/if}
  </div>

  <button
    type="button"
    class="win-btn win-btn-close win-close"
    aria-label={`Close ${win.title}`}
    onpointerdown={stopFocus}
    onclick={() => onClose(win.id)}
  >
    <svg viewBox="0 0 10 10" width="9" height="9" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true">
      <path d="M2 2l6 6M8 2L2 8" />
    </svg>
  </button>
</div>

<style>
  .win-controls {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    flex-shrink: 0;
  }

  :global(.win-frame[data-chrome="macos"]) .win-controls {
    order: 1;
    grid-column: auto;
    justify-self: start;
    flex-direction: row;
    gap: 0;
  }

  :global(.win-frame[data-chrome="macos"]) .win-btn-close {
    order: 1;
    background-color: #ff5f57;
  }

  :global(.win-frame[data-chrome="macos"]) .win-btn-min {
    order: 2;
    background-color: #febc2e;
  }

  :global(.win-frame[data-chrome="macos"]) .win-max-wrap {
    order: 3;
  }

  :global(.win-frame[data-chrome="macos"]) .win-btn-max {
    background-color: #28c840;
  }

  :global(.win-frame[data-chrome="macos"]) .win-btn {
    width: 24px;
    height: 24px;
    min-width: 24px;
    min-height: 24px;
    /* Keep the 12px light inside a keyboard and pointer target twice its diameter. */
    box-sizing: border-box;
    padding: 6px;
    background-clip: content-box;
    border: 0;
    border-radius: 50%;
    box-shadow: none;
    color: transparent;
    display: inline-grid;
    place-items: center;
    transition: filter 120ms ease, color 120ms ease, background-color 120ms ease, opacity 120ms ease;
  }

  :global(.win-frame[data-chrome="macos"]) .win-btn svg {
    width: 7px;
    height: 7px;
  }

  /* Unfocused macOS windows keep grey lights until the cluster is hovered. */
  :global(.win-frame[data-chrome="macos"]:not(.focused)) .win-btn {
    background-color: var(--fill2, rgba(120, 120, 128, 0.36));
    opacity: 0.82;
  }

  :global(.win-frame[data-chrome="macos"]:not(.focused)) .win-controls:hover .win-btn {
    opacity: 1;
  }

  :global(.win-frame[data-chrome="macos"]:not(.focused)) .win-controls:hover .win-btn-close {
    background-color: #ff5f57;
  }

  :global(.win-frame[data-chrome="macos"]:not(.focused)) .win-controls:hover .win-btn-min {
    background-color: #febc2e;
  }

  :global(.win-frame[data-chrome="macos"]:not(.focused)) .win-controls:hover .win-btn-max {
    background-color: #28c840;
  }

  :global(.win-frame[data-chrome="macos"]) .win-controls:hover .win-btn,
  :global(.win-frame[data-chrome="macos"]) .win-btn:focus-visible {
    color: rgba(0, 0, 0, 0.65);
  }

  :global(.win-frame[data-chrome="macos"]) .win-btn:active {
    filter: brightness(0.88);
  }

  :global(.win-frame[data-chrome="macos"]) .win-close:hover {
    border-color: transparent;
    color: rgba(0, 0, 0, 0.65);
  }

  .win-max-wrap {
    position: relative;
    display: inline-flex;
    align-items: center;
  }

  .win-btn {
    min-width: 2rem;
    min-height: 2rem;
    padding: 0.2rem 0.45rem;
    font-size: 0.8125rem;
    line-height: 1;
    display: inline-grid;
    place-items: center;
  }

  .win-close:hover {
    border-color: var(--danger);
    color: var(--danger);
  }
</style>
