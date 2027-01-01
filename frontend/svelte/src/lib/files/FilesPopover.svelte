<script lang="ts">
  import { onMount, type Snippet } from "svelte";

  let { label, children, onClose }: {
    label: string;
    children: Snippet;
    onClose: () => void;
  } = $props();

  let panel: HTMLDivElement;

  onMount(() => {
    const trigger = panel.previousElementSibling as HTMLButtonElement;
    const touch = !!panel.closest(".is-ios-files");
    const finder = panel.closest(".is-finder");
    function items() {
      const scope = touch && panel.querySelector(".touch-branch:popover-open") || panel;
      return Array.from(scope.querySelectorAll<HTMLElement>("button:enabled, a[href]")).filter((item) => item.getClientRects().length);
    }
    function position() {
      const rect = trigger.getBoundingClientRect();
      const margin = touch ? 16 : 8;
      const spaceBelow = window.innerHeight - rect.bottom - margin;
      const spaceAbove = rect.top - margin;
      const up = spaceBelow < panel.scrollHeight + margin && spaceAbove > spaceBelow;
      panel.style.maxHeight = `${Math.max(0, (up ? spaceAbove : spaceBelow) - 4)}px`;
      panel.style.top = `${up ? rect.top - panel.offsetHeight - 4 : rect.bottom + 4}px`;
      // Keep trailing actions beside the trigger, inside the active Finder window when possible.
      const right = finder?.getBoundingClientRect().right ?? window.innerWidth;
      const trailing = touch || (finder && rect.left + panel.offsetWidth > right);
      const x = trailing ? rect.right - panel.offsetWidth : rect.left;
      panel.style.left = `${Math.max(margin, Math.min(x, window.innerWidth - margin - panel.offsetWidth))}px`;
    }
    function dismiss(event: Event) {
      if (event.target instanceof Node && !panel.contains(event.target) && !trigger.contains(event.target)) onClose();
    }
    function navigate(event: KeyboardEvent) {
      const list = items();
      const index = list.indexOf(document.activeElement as HTMLElement);
      if (event.target instanceof HTMLSelectElement && event.key !== "Escape") return;
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        trigger.focus({ preventScroll: true });
        onClose();
      } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key) && list.length) {
        event.preventDefault();
        event.stopPropagation();
        const next = event.key === "Home" ? 0 : event.key === "End" ? list.length - 1 : index + (event.key === "ArrowUp" ? -1 : 1);
        list[(next + list.length) % list.length].focus();
      }
    }
    function choose(event: MouseEvent) {
      if (!(event.target instanceof Element) || !event.target.closest("button, a")) return;
      if (touch && event.target.closest("[data-branch], [data-branch-back]")) return;
      trigger.focus({ preventScroll: true });
      onClose();
    }
    panel.showPopover();
    position();
    items()[0]?.focus({ preventScroll: true });
    panel.addEventListener("keydown", navigate);
    panel.addEventListener("click", choose, true);
    document.addEventListener("pointerdown", dismiss, true);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("scroll", position, true);
    window.addEventListener("resize", position);
    return () => {
      panel.removeEventListener("keydown", navigate);
      panel.removeEventListener("click", choose, true);
      document.removeEventListener("pointerdown", dismiss, true);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("scroll", position, true);
      window.removeEventListener("resize", position);
    };
  });
</script>

<div class="files-popover" bind:this={panel} popover="manual" role="group" aria-label={label}>
  {@render children()}
</div>

<style>
  .files-popover {
    position: fixed;
    inset: auto;
    margin: 0;
    overflow: auto;
    overscroll-behavior: contain;
    width: max-content;
    min-width: min(11rem, calc(100vw - 1rem));
    max-width: min(20rem, calc(100vw - 1rem));
    padding: .25rem;
    background: var(--panel-solid);
    color: var(--text);
    border: var(--feature-rule);
    border-radius: var(--feature-panel-radius);
    box-shadow: var(--shadow-pop);
  }
  .files-popover:popover-open { display: grid; }
  .files-popover :global(:is(button, a)) {
    display: flex;
    gap: .625rem;
    align-items: center;
    justify-content: start;
    min-height: var(--ui-control-height);
    font: inherit;
    color: inherit;
    background: transparent;
    border: 0;
    border-radius: var(--ui-control-radius);
    padding: .25rem var(--ui-control-padding);
    text-decoration: none;
    text-align: start;
  }
  .files-popover :global(:is(button, a):hover) { background: var(--fill); }
  .files-popover :global([aria-pressed=true]) { background: var(--fill); font-weight: 600; }
  .files-popover :global(button.danger) { color: var(--danger); }
  .files-popover :global(hr) { margin: .25rem; border: 0; border-bottom: var(--feature-rule); }
</style>
