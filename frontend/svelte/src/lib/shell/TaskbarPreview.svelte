<script lang="ts">
  import { tick } from "svelte";
  import { windowCountLabel, windowLabels, type TaskbarWindow } from "./taskbar-preview.ts";

  let {
    active = false, title, windows, onFocus,
  }: {
    active?: boolean;
    title: string;
    windows: readonly TaskbarWindow[];
    onFocus: (id: string) => void;
  } = $props();

  let pinned = $state(false);
  let dismissed = $state(false);
  let overPreview = $state(false);
  let linger = $state(false);
  let trigger = $state<HTMLButtonElement>();
  let popup = $state<HTMLDivElement>();
  let countLabel = $derived(windowCountLabel(windows.length));
  let labels = $derived(windowLabels(windows));
  let shown = $derived(windows.length > 0 && !dismissed && linger);

  $effect(() => {
    if (active || pinned || overPreview) {
      linger = true;
      return;
    }
    const timer = setTimeout(() => { linger = false; }, 200);
    return () => clearTimeout(timer);
  });

  $effect(() => {
    if (!active) dismissed = false;
  });

  function dismiss() {
    pinned = false;
    overPreview = false;
    linger = false;
    dismissed = true;
  }

  function togglePinned() {
    if (pinned) {
      dismiss();
      return;
    }
    pinned = true;
    dismissed = false;
    void tick().then(() => popup?.querySelector("button")?.focus());
  }

  $effect(() => {
    if (!shown || !popup) return;
    const node = popup;
    const closeOutside = (event: Event) => {
      const target = event.target as Node;
      if (!node.contains(target) && !trigger?.contains(target)) dismiss();
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (pinned) trigger?.focus();
      dismiss();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", closeOutside);
    window.addEventListener("focusin", closeOutside);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", closeOutside);
      window.removeEventListener("focusin", closeOutside);
    };
  });
</script>

{#if countLabel}
  <button
    type="button"
    class="tb-count"
    bind:this={trigger}
    aria-expanded={shown}
    aria-label={`Show ${title} windows, ${countLabel}`}
    title={`Show ${title} windows`}
    onclick={togglePinned}
  >{windows.length}</button>
{/if}
{#if shown}
  <div
    bind:this={popup}
    class="tb-preview"
    role="group"
    aria-label={`${title} windows`}
    onpointerenter={() => { overPreview = true; }}
    onpointerleave={() => { overPreview = false; }}
  >
    {#each windows as win (win.id)}
      <button type="button" class="tb-preview-btn" onclick={() => { dismiss(); onFocus(win.id); }}>
        <span class="tb-preview-title">{labels.get(win.id)}</span>
        <span class="tb-preview-state">{win.minimized ? "Minimized" : "Open"}</span>
      </button>
    {/each}
  </div>
{/if}

<style>
  .tb-count {
    position: absolute;
    top: 0;
    right: 0;
    min-width: 17px;
    min-height: 17px;
    padding: 0 3px;
    border: 0;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: .625rem;
    font-weight: 700;
    line-height: 17px;
  }

  .tb-preview {
    position: absolute;
    left: 50%;
    transform: translateX(-50%);
    bottom: calc(100% + 6px);
    z-index: 3;
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: min(14rem, 38vw);
    max-height: calc(100dvh - 5rem);
    overflow-y: auto;
    padding: 6px;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-solid);
    color: var(--text);
    box-shadow: var(--shadow-pop);
  }

  .tb-preview-btn {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    width: 100%;
    min-height: 44px;
    flex-shrink: 0;
    padding: 6px 8px;
    border: 0;
    border-radius: 4px;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .tb-preview-btn:hover,
  .tb-preview-btn:focus-visible { background: var(--fill); }
  .tb-preview-title { overflow-wrap: anywhere; font-size: .8125rem; font-weight: 600; }
  .tb-preview-state { color: var(--muted); font-size: .75rem; }

  @media (max-width: 560px) {
    .tb-preview { left: 0; transform: none; }
  }
</style>
