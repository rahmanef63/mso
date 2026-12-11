<script lang="ts">
  import { windowCountLabel, type TaskbarWindow } from "./taskbar-preview.ts";

  let {
    active = false,
    title,
    windows,
    onFocus,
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
  let pop = $state<HTMLDivElement | null>(null);
  let countLabel = $derived(windowCountLabel(windows.length));
  let holding = $derived(active || pinned || overPreview);
  let shown = $derived(windows.length > 0 && !dismissed && linger);

  $effect(() => {
    if (holding) {
      linger = true;
      return;
    }
    const timer = setTimeout(() => { linger = false; }, 200);
    return () => clearTimeout(timer);
  });

  function place(node: HTMLElement) {
    const anchor = node.parentElement?.closest(".tb-app-wrap") ?? node.parentElement;
    if (!anchor) return;
    const rect = anchor.getBoundingClientRect();
    node.style.left = `${rect.left + rect.width / 2}px`;
    node.style.bottom = `${window.innerHeight - rect.top - 6}px`;
  }

  $effect(() => {
    if (!shown || !pop) return;
    const node = pop;
    place(node);
    node.showPopover();
    const scroller = node.parentElement?.closest(".tb-apps");
    const onMove = () => place(node);
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      pinned = false;
      dismissed = true;
    };
    scroller?.addEventListener("scroll", onMove, { passive: true });
    window.addEventListener("resize", onMove);
    window.addEventListener("keydown", onKey);
    return () => {
      scroller?.removeEventListener("scroll", onMove);
      window.removeEventListener("resize", onMove);
      window.removeEventListener("keydown", onKey);
      if (node.matches(":popover-open")) node.hidePopover();
    };
  });

  $effect(() => {
    if (!active) dismissed = false;
  });

  function togglePinned(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    pinned = !pinned;
    dismissed = false;
  }

  function focusWindow(id: string) {
    pinned = false;
    overPreview = false;
    dismissed = true;
    onFocus(id);
  }

</script>

{#if countLabel}
  <button
    type="button"
    class="tb-count"
    aria-expanded={shown}
    aria-label={`${title}, ${countLabel}`}
    onclick={togglePinned}
  >{windows.length}</button>
{/if}
{#if shown}
  <div
    bind:this={pop}
    popover="manual"
    class="tb-preview-anchor"
    role="group"
    aria-label={`${title} windows`}
    onpointerenter={() => { overPreview = true; }}
    onpointerleave={() => { overPreview = false; }}
  >
    <div class="tb-preview">
    {#each windows as win (win.id)}
      <button type="button" class="tb-preview-btn" onclick={() => focusWindow(win.id)}>
        <span class="tb-preview-title">{win.title}</span>
        <span class="tb-preview-state">{win.minimized ? "Minimized" : "Open"}</span>
      </button>
    {/each}
    </div>
  </div>
{/if}

<style>
  .tb-count {
    position: absolute;
    top: 1px;
    right: 1px;
    z-index: 2;
    min-width: 16px;
    height: 16px;
    padding: 0 3px;
    border: 0;
    border-radius: 999px;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 10px;
    font-weight: 700;
    line-height: 16px;
  }

  .tb-count:focus-visible,
  .tb-preview-btn:focus-visible {
    outline: 2px solid var(--text);
    outline-offset: 1px;
  }

  .tb-preview-anchor {
    position: fixed;
    inset: auto;
    margin: 0;
    padding: 0 0 8px;
    border: 0;
    background: transparent;
    transform: translateX(-50%);
    z-index: 3;
  }

  .tb-preview {
    display: flex;
    flex-direction: column;
    gap: 2px;
    width: max-content;
    min-width: 11rem;
    max-width: 16rem;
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
    gap: 1px;
    width: 100%;
    min-height: var(--ui-control-height);
    padding: 6px 8px;
    border: 0;
    border-radius: 6px;
    background: transparent;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }

  .tb-preview-btn:hover,
  .tb-preview-btn:focus-visible {
    background: var(--fill);
  }

  .tb-preview-title {
    max-width: 14rem;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 13px;
    font-weight: 600;
  }

  .tb-preview-state {
    color: var(--muted);
    font-size: 11px;
  }
</style>
