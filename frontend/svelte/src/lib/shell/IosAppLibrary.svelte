<script lang="ts">
  import { onMount, type Snippet } from "svelte";
  import { trapFocus } from "./focus-scope.ts";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import type { DockAppDef } from "./shell-registry.ts";

  let {
    origin,
    total,
    filteredLibrary,
    isFramed,
    isPadMode,
    libraryQuery = $bindable(""),
    launchApp,
    onClose,
    onOpenShortcuts,
    onKeydown,
    widgetsSlot,
  }: {
    origin: { x: number; y: number };
    total: number;
    filteredLibrary: readonly DockAppDef[];
    isFramed: boolean;
    isPadMode: boolean;
    libraryQuery?: string;
    launchApp: (item: DockAppDef) => void;
    onClose: () => void;
    onOpenShortcuts: () => void;
    onKeydown: (event: KeyboardEvent) => void;
    widgetsSlot?: Snippet;
  } = $props();
  let sheet: HTMLDivElement;
  let scroller: HTMLDivElement;

  onMount(() => {
    // Focus the sheet without raising the software keyboard over the grid.
    sheet.focus({ preventScroll: true });
    if (document.documentElement.dataset.reducedMotion === "true"
      || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = sheet.getBoundingClientRect();
    const anchor = `${origin.x - box.left}px ${origin.y - box.top}px`;
    const animation = sheet.animate([
      { transformOrigin: anchor, transform: "scale(0.94)", opacity: 0 },
      { transformOrigin: anchor, transform: "none", opacity: 1 },
    ], { duration: 160, easing: "ease-out" });
    return () => animation.cancel();
  });
</script>

<div
  class="ios-library-backdrop"
  class:is-contained={isFramed}
  role="presentation"
  onclick={onClose}
>
  <div
    id="ios-app-library"
    bind:this={sheet}
    {@attach trapFocus}
    class="ios-library-sheet"
    role="dialog"
    aria-modal="true"
    aria-labelledby="ios-library-title"
    tabindex="-1"
    onclick={(e) => e.stopPropagation()}
    onkeydown={onKeydown}
  >
    <header class="ios-library-head">
      <div class="ios-library-head-copy">
        <h2 id="ios-library-title">App Library</h2>
        <p class="ios-library-sub">{total} {total === 1 ? "app" : "apps"}</p>
      </div>
      <div class="ios-library-head-actions">
        <button
          type="button"
          class="ios-library-action"
          onclick={onOpenShortcuts}
        >
          Shortcuts
        </button>
        <button type="button" class="ios-library-close" onclick={onClose}>
          Done
        </button>
      </div>
    </header>

    <div class="ios-library-search-wrap">
      <input
        type="search"
        class="ios-library-search"
        aria-label="Search all apps"
        placeholder="Search apps"
        bind:value={libraryQuery}
        oninput={() => { scroller.scrollTop = 0; }}
      />
    </div>

    <div class="ios-library-content" bind:this={scroller}>
      <div class="ios-library-grid" class:is-pad={isPadMode}>
        {#each filteredLibrary as item (item.app)}
          <button
            type="button"
            class="ios-library-tile"
            aria-label={item.label}
            title={item.title}
            onclick={() => launchApp(item)}
          >
            <span class="ios-squircle ios-library-squircle">
              <AppSquircleIcon app={item.app} chrome="ios" />
            </span>
            <span class="ios-library-label">{item.title}</span>
          </button>
        {/each}
        {#if filteredLibrary.length === 0}
          <p class="ios-library-empty">
            {total === 0 ? "No apps available." : "No matching apps"}
          </p>
        {/if}
      </div>

      {#if widgetsSlot}
        <div class="ios-library-widgets">
          {@render widgetsSlot()}
        </div>
      {/if}
    </div>
  </div>
</div>

<style>
  /* Same tile shape as the Home Screen grid (IosHomeScreen); the library rules below refine it. */
  .ios-squircle {
    width: min(58px, 100%);
    max-width: 58px;
    aspect-ratio: 1;
    border-radius: 23%;
    overflow: hidden;
    display: grid;
    place-items: center;
    filter: drop-shadow(0 7px 13px rgba(0, 0, 0, 0.3));
    transition: transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
    flex-shrink: 0;
  }

  /* App Library Sheet */
  .ios-library-backdrop {
    position: fixed;
    inset: 0;
    z-index: 55;
    display: grid;
    grid-template: minmax(0, 1fr) / minmax(0, 1fr);
    place-items: end center;
    padding-top: max(12px, env(safe-area-inset-top, 0px));
    padding-right: max(12px, env(safe-area-inset-right, 0px));
    padding-bottom: max(12px, env(safe-area-inset-bottom, 0px));
    padding-left: max(12px, env(safe-area-inset-left, 0px));
    background: rgba(6, 10, 20, 0.5);
    -webkit-backdrop-filter: blur(10px);
    backdrop-filter: blur(10px);
  }

  .ios-library-backdrop.is-contained {
    position: absolute;
    border-radius: inherit;
  }

  .ios-library-sheet {
    width: min(36rem, 100%);
    max-height: min(100%, max(82%, 19rem));
    box-sizing: border-box;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 16px;
    border-radius: 26px;
    background: var(--bg, var(--panel-solid));
    color: var(--label, var(--text));
    border: 0.5px solid transparent;
    box-shadow: 0 22px 60px rgba(0, 0, 0, 0.42);
    overflow: hidden;
  }

  .ios-library-head {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: 8px;
  }

  .ios-library-head-copy {
    display: grid;
    gap: 2px;
    min-width: 0;
  }

  .ios-library-sub {
    margin: 0;
    font-size: 12.5px;
    color: var(--muted);
  }

  .ios-library-head-actions {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }

  .ios-library-action,
  .ios-library-close {
    min-height: 44px;
    padding: 4px 12px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 600;
  }

  .ios-library-close {
    background: var(--tint, var(--accent));
    color: #ffffff;
    border-color: transparent;
  }

  @media (pointer: coarse), (max-width: 640px) {
    .ios-library-action,
    .ios-library-close {
      min-height: 44px;
    }
  }

  .ios-library-search-wrap {
    min-width: 0;
  }

  .ios-library-search {
    width: 100%;
    min-height: 44px;
    border-radius: 12px;
    padding: 6px 12px;
    background: var(--fill, var(--surface));
    color: var(--label, var(--text));
    border: 0.5px solid var(--sep, var(--border));
    font-size: 16px;
  }

  .ios-library-content {
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    flex: 1 1 auto;
    scrollbar-width: thin;
  }

  .ios-library-grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 14px 8px;
    padding: 4px 2px;
    min-width: 0;
    min-height: 0;
  }

  .ios-library-grid.is-pad {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }

  .ios-library-tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 5px;
    padding: 4px 2px;
    min-width: 0;
    min-height: 0;
    background: transparent;
    border: 0;
    border-radius: 14px;
    color: var(--label, var(--text));
  }

  .ios-library-tile:hover {
    background: var(--fill, var(--surface));
  }

  .ios-library-squircle {
    width: min(52px, 100%);
    max-width: 52px;
  }

  .ios-library-label {
    width: 100%;
    overflow-wrap: anywhere;
    line-height: 1.25;
    font-size: .75rem;
    text-align: center;
    color: var(--label, var(--text));
  }

  .ios-library-empty {
    grid-column: 1 / -1;
    margin: 16px 0;
    text-align: center;
    font-size: 14px;
    color: var(--muted);
  }

  .ios-library-widgets {
    border-top: 0.5px solid var(--sep, var(--border));
    padding-top: 8px;
    overflow-x: auto;
  }

  @media (max-height: 440px) {
    .ios-library-sheet { padding: 8px; gap: 4px; max-height: 100%; }
    .ios-library-sub { display: none; }
  }

  :global(:root[data-reduce-glass="true"]) .ios-library-backdrop {
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  :global(:root[data-reduced-motion="true"]) .ios-squircle {
    animation: none;
    transition: none;
  }
</style>
