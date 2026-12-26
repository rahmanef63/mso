<script lang="ts">
  import { onMount } from "svelte";
  import { anchorSnapMenu, SNAP_LAYOUT_OPTIONS } from "./snap-layout.ts";
  import type { SnapZone } from "./window-store.ts";

  let { anchor, title, alignLeft, onSnap, onClose }: {
    anchor: HTMLButtonElement;
    title: string;
    alignLeft: boolean;
    onSnap: (zone: SnapZone) => void;
    onClose: () => void;
  } = $props();

  let menu: HTMLDivElement;
  onMount(() => anchorSnapMenu(menu, anchor, alignLeft));

  function outside(event: Event) {
    const node = event.target;
    if (node instanceof Node && !menu.contains(node) && !anchor.contains(node)) onClose();
  }

  function handleKey(event: KeyboardEvent) {
    const inside = menu.contains(document.activeElement);
    if (event.key === "Escape" || (inside && event.key === "Tab")) {
      if (inside) anchor.focus({ preventScroll: true });
      if (event.key === "Escape") event.preventDefault();
      onClose();
      return;
    }
    if (!inside) return;
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>("[data-snap-option]"));
    const current = items.findIndex((item) => item === document.activeElement);
    let next: number;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "ArrowDown":
      case "ArrowRight": next = (current + 1) % items.length; break;
      case "ArrowUp":
      case "ArrowLeft": next = (current + items.length - 1) % items.length; break;
      default: return;
    }
    event.preventDefault();
    items[next]?.focus();
  }
</script>

<svelte:window onkeydown={handleKey} onpointerdown={outside} onfocusin={outside} onblur={onClose} />

<div
  bind:this={menu}
  class="snap-popover"
  role="menu"
  popover="manual"
  tabindex="-1"
  aria-label={`Snap layouts for ${title}`}
  onpointerdown={(event) => event.stopPropagation()}
>
  <div class="snap-popover-title" role="presentation">Snap Layout</div>
  <div class="snap-grid">
    {#each SNAP_LAYOUT_OPTIONS as opt (opt.zone)}
      <button
        type="button"
        role="menuitem"
        tabindex="-1"
        class="snap-opt"
        aria-label={`${opt.label} (${title})`}
        title={opt.label}
        data-snap-option={opt.zone}
        onclick={(event) => {
          event.stopPropagation();
          anchor.focus({ preventScroll: true });
          onSnap(opt.zone);
        }}
      >
        <span class={`snap-glyph zone-${opt.zone}`} aria-hidden="true">
          <span class="snap-fill"></span>
        </span>
        <span class="snap-opt-label">{opt.label}</span>
      </button>
    {/each}
  </div>
</div>

<style>
  .snap-popover {
    position: absolute;
    inset: auto;
    margin: 0;
    color: var(--text);
    overflow-y: auto;
    overscroll-behavior: contain;
    z-index: 60;
    width: 18rem;
    padding: 0.5rem;
    border-radius: 0.625rem;
    border: 1px solid var(--border);
    background: var(--panel-solid);
    box-shadow: var(--shadow-pop);
    display: grid;
    gap: 0.375rem;
  }

  .snap-popover:popover-open { position: fixed; }

  .snap-popover-title {
    font-size: 0.6875rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--muted);
    padding: 0 0.125rem;
  }

  .snap-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 0.3125rem;
  }

  .snap-opt {
    display: flex;
    align-items: center;
    gap: 0.45rem;
    min-height: 2rem;
    padding: 0.3125rem 0.45rem;
    border-radius: 0.4375rem;
    border: 1px solid var(--border);
    background: color-mix(in srgb, var(--panel-solid) 65%, transparent);
    color: var(--text);
    font-size: 0.75rem;
    font-weight: 500;
    text-align: left;
  }

  .snap-opt[data-snap-option="full"] { grid-column: 1 / -1; justify-content: center; }

  .snap-opt:hover,
  .snap-opt:focus-visible {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--accent-text);
    outline: none;
  }

  .snap-glyph {
    position: relative;
    width: 1.25rem;
    height: 0.875rem;
    border-radius: 0.1875rem;
    border: 1px solid currentColor;
    opacity: 0.85;
    flex-shrink: 0;
    overflow: hidden;
  }

  .snap-fill {
    position: absolute;
    background: currentColor;
    opacity: 0.75;
  }

  .snap-glyph.zone-left .snap-fill { left: 0; top: 0; width: 50%; height: 100%; }
  .snap-glyph.zone-right .snap-fill { right: 0; top: 0; width: 50%; height: 100%; }
  .snap-glyph.zone-full .snap-fill { inset: 0; }
  .snap-glyph.zone-tl .snap-fill { left: 0; top: 0; width: 50%; height: 50%; }
  .snap-glyph.zone-tr .snap-fill { right: 0; top: 0; width: 50%; height: 50%; }
  .snap-glyph.zone-bl .snap-fill { left: 0; bottom: 0; width: 50%; height: 50%; }
  .snap-glyph.zone-br .snap-fill { right: 0; bottom: 0; width: 50%; height: 50%; }

  .snap-opt-label {
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
