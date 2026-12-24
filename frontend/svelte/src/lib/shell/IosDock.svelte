<script lang="ts">
  import type { Snippet } from "svelte";
  import AppSquircleIcon from "./AppSquircleIcon.svelte";
  import type { DockAppDef } from "./shell-registry.ts";

  // Split view needs a Dock shortcut to the Library because the grid is not visible.
  let {
    pinnedDockApps,
    openAppSet,
    isPadMode,
    isFramed,
    libraryOpen,
    launchApp,
    onToggleLibrary,
    children,
  }: {
    pinnedDockApps: readonly DockAppDef[];
    openAppSet: ReadonlySet<string>;
    isPadMode: boolean;
    isFramed: boolean;
    libraryOpen: boolean;
    launchApp: (item: DockAppDef) => void;
    onToggleLibrary: (event: MouseEvent) => void;
    children: Snippet;
  } = $props();
</script>

<div class="ios-dock-wrap" class:is-pad={isPadMode} class:is-fluid={!isFramed}>
  <nav class="app-dock ios-dock" class:is-pad={isPadMode} aria-label="Workspace apps">
    {#each pinnedDockApps as item (item.app)}
      <button
        type="button"
        class="dock-item ios-dock-item"
        aria-label={item.label}
        title={item.title}
        onclick={() => launchApp(item)}
      >
        <span class="dock-icon-box ios-dock-icon">
          <AppSquircleIcon app={item.app} chrome="ios" />
        </span>
        {#if openAppSet.has(item.app)}
          <span class="dock-running-dot ios-dock-dot" aria-hidden="true"></span>
        {/if}
      </button>
    {/each}

    {#if isPadMode}
      <button
        type="button"
        class="dock-item ios-dock-item ios-all-apps-btn"
        aria-label="App Library"
        title="App Library"
        aria-expanded={libraryOpen}
        aria-controls="ios-app-library"
        onclick={onToggleLibrary}
      >
        <span class="dock-icon-box ios-dock-icon ios-all-apps-glyph" aria-hidden="true">
          <span class="ios-dots-grid">
            <span></span><span></span><span></span><span></span>
          </span>
        </span>
      </button>
    {/if}
  </nav>

  {@render children()}
</div>

<style>
  /* Floating Liquid Glass Springboard Dock */
  .ios-dock-wrap {
    /* A flex sibling below .ios-main, so the dock is already pinned by the locked shell. */
    position: relative;
    z-index: 35;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 10px;
    padding-top: 6px;
    padding-right: max(12px, env(safe-area-inset-right, 0px));
    padding-bottom: max(6px, env(safe-area-inset-bottom, 0px));
    padding-left: max(12px, env(safe-area-inset-left, 0px));
    pointer-events: none;
    width: 100%;
    max-width: 100%;
    flex-shrink: 0;
  }

  .ios-dock-wrap.is-fluid {
    gap: 4px;
  }

  :global(.ios-shell) .ios-dock.app-dock {
    pointer-events: auto;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: clamp(12px, 5vw, 24px);
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: none;
    width: auto;
    max-width: 100%;
    padding: 11px 15px;
    border-radius: 31px;
    background: var(--ios-dock-surface);
    border: 0.5px solid transparent;
    box-shadow:
      inset 0 0.5px 0 var(--ios-dock-hi),
      0 12px 34px var(--ios-dock-shadow);
    -webkit-backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
    backdrop-filter: blur(var(--blur, 26px)) saturate(180%);
  }

  :global(.ios-shell) .ios-dock.app-dock.is-pad {
    gap: 20px;
    padding: 13px 19px;
    border-radius: 34px;
  }

  :global(.ios-shell) .ios-dock.app-dock::-webkit-scrollbar {
    display: none;
  }

  :global(.ios-shell) .ios-dock .ios-dock-item {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    min-width: 0;
    min-height: 0;
    padding: 0;
    border: 0;
    border-radius: 23%;
    background: transparent;
    color: #ffffff;
    flex-shrink: 0;
    transition: transform 140ms cubic-bezier(0.2, 0.8, 0.2, 1);
  }

  :global(.ios-shell) .ios-dock .ios-dock-item:hover {
    background: transparent;
    transform: translateY(-2px);
  }

  :global(.ios-shell) .ios-dock .ios-dock-item:active {
    transform: scale(0.91);
  }

  :global(.ios-shell) .ios-dock .ios-dock-icon {
    width: 56px;
    height: 56px;
    border-radius: 23%;
    overflow: hidden;
    display: grid;
    place-items: center;
    box-shadow: none;
    filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.25));
  }

  :global(.ios-shell) .ios-dock.is-pad .ios-dock-icon {
    width: 62px;
    height: 62px;
  }

  @media (max-width: 390px) {
    :global(.ios-shell) .ios-dock.app-dock {
      gap: clamp(12px, 5vw, 20px);
      padding: 11px 16px;
      border-radius: 28px;
    }

    :global(.ios-shell) .ios-dock .ios-dock-icon {
      width: 56px;
      height: 56px;
    }
  }

  @media (max-width: 350px) {
    :global(.ios-shell) .ios-dock.app-dock {
      gap: clamp(8px, 4vw, 14px);
      padding: 10px 14px;
      border-radius: 25px;
    }

    :global(.ios-shell) .ios-dock .ios-dock-icon {
      width: 52px;
      height: 52px;
    }
  }

  .ios-dock-dot {
    position: absolute;
    bottom: -6px;
    left: 50%;
    transform: translateX(-50%);
    width: 4px;
    height: 4px;
    border-radius: 999px;
    background: #ffffff;
    box-shadow: 0 0 6px rgba(255, 255, 255, 0.9);
  }

  .ios-all-apps-glyph {
    background: rgba(255, 255, 255, 0.24);
    border: 0.5px solid rgba(255, 255, 255, 0.34);
  }

  .ios-dots-grid {
    display: grid;
    grid-template-columns: repeat(2, 9px);
    gap: 5px;
  }

  .ios-dots-grid span {
    width: 9px;
    height: 9px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.92);
  }

  :global(:root[data-reduce-glass="true"]) :global(.ios-shell) .ios-dock.app-dock {
    background: var(--panel-solid);
    color: var(--text);
    text-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  :global(:root[data-high-contrast="true"]) :global(.ios-shell) .ios-dock.app-dock {
    background: #0b0d14;
    color: #ffffff;
    border: 2px solid #ffffff;
    box-shadow: none;
    -webkit-backdrop-filter: none;
    backdrop-filter: none;
  }

  @media (prefers-reduced-motion: reduce) {
    :global(.ios-shell) .ios-dock .ios-dock-item { transition: none; }
    :global(.ios-shell) .ios-dock .ios-dock-item:is(:hover, :active) { transform: none; }
  }

  :global(:root[data-reduced-motion="true"]) :global(.ios-shell) .ios-dock .ios-dock-item {
    animation: none;
    transition: none;
  }
</style>
