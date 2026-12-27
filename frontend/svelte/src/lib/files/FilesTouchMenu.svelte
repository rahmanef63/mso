<script lang="ts">
  import { onMount, tick, type Snippet } from "svelte";
  import "./files-touch-menu.css";

  let { children, views, sorting, tools }: {
    children: Snippet; views: Snippet; sorting: Snippet; tools: Snippet;
  } = $props();

  const groups = [
    { label: "View", icon: "M3 4h7v7H3zM14 4h7v7h-7zM3 15h7v5H3zM14 15h7v5h-7z" },
    { label: "Sort by", icon: "M3 6h12M3 12h9M3 18h6M18 7v12m-4-4 4 4 4-4" },
    { label: "Tools", icon: "M3 7h6m4 0h8M3 17h10m4 0h4M9 4h4v6H9zM13 14h4v6h-4z" },
  ];
  const uid = $props.id();
  let quick: HTMLDivElement;
  let branch: HTMLDivElement;
  let current = $state<HTMLButtonElement | null>(null);
  let label = $derived(current?.dataset.branch);
  let inline = $state(false);

  function position() {
    if (!current || !branch.matches(":popover-open")) return;
    const parent = quick.closest(".files-popover")!.getBoundingClientRect();
    const row = current.getBoundingClientRect();
    const margin = 8;
    const right = parent.right - margin;
    const left = parent.left + margin - branch.offsetWidth;
    const fitsRight = right + branch.offsetWidth <= innerWidth - margin;
    inline = !quick.closest('[data-device-form="ipad"]') || (!fitsRight && left < margin);
    const x = inline ? parent.left : fitsRight ? right : left;
    const y = inline ? parent.top : row.top - 10;
    branch.style.left = x + "px";
    branch.style.top = Math.max(margin, Math.min(y, innerHeight - branch.offsetHeight - margin)) + "px";
  }

  function close(restore = true) {
    const trigger = current;
    current = null;
    if (branch.matches(":popover-open")) branch.hidePopover();
    if (restore) trigger?.focus({ preventScroll: true });
  }

  async function open(trigger: HTMLButtonElement) {
    if (trigger === current) return close();
    current = trigger;
    await tick();
    if (!branch?.isConnected || trigger !== current) return;
    if (!branch.matches(":popover-open")) branch.showPopover();
    branch.scrollTop = 0;
    position();
    await tick();
    if (!branch?.isConnected || trigger !== current) return;
    position();
    branch.querySelector<HTMLButtonElement>("button:not([data-branch-back]):enabled")?.focus({ preventScroll: true });
  }

  onMount(() => {
    const panel = quick.closest<HTMLElement>(".files-popover")!;
    function navigate(event: KeyboardEvent) {
      const button = event.target;
      if (!(button instanceof HTMLButtonElement)) return;
      if (event.key === "ArrowRight" && button.hasAttribute("data-branch")) {
        event.preventDefault();
        event.stopPropagation();
        void open(button);
      } else if (current && ["Escape", "ArrowLeft"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }
    function dismiss(event: Event) {
      const target = event.target;
      if (current && target instanceof Node && !branch.contains(target) && !current.contains(target)) close(false);
    }
    panel.addEventListener("keydown", navigate, true);
    panel.addEventListener("focusin", dismiss);
    panel.addEventListener("pointerdown", dismiss);
    panel.addEventListener("scroll", position);
    const observer = new ResizeObserver(position);
    observer.observe(panel);
    observer.observe(branch);
    window.addEventListener("resize", position);
    return () => {
      panel.removeEventListener("keydown", navigate, true);
      panel.removeEventListener("focusin", dismiss);
      panel.removeEventListener("pointerdown", dismiss);
      panel.removeEventListener("scroll", position);
      observer.disconnect();
      window.removeEventListener("resize", position);
    };
  });
</script>

<div class="touch-quick" bind:this={quick}>
  {@render children()}
</div>
<hr />
{#each groups as group}
  <button type="button" data-branch={group.label} aria-expanded={label === group.label}
    aria-controls={uid} onclick={(event) => open(event.currentTarget)}>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d={group.icon} /></svg>
    {group.label}
    <svg class="touch-disclosure" viewBox="0 0 14 20" aria-hidden="true"><path d="m5 6 4 4-4 4"/></svg>
  </button>
{/each}
<hr />
<div class="touch-branch" class:inline popover="manual" role="group" aria-label={label} id={uid} bind:this={branch}>
  {#if inline}
    <button type="button" data-branch-back onclick={() => close()} aria-label="Back to Actions">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 6-6 6 6 6"/></svg>
      {label}
    </button>
    <hr />
  {/if}
  {#if label === "View"}{@render views()}
  {:else if label === "Sort by"}{@render sorting()}
  {:else if label === "Tools"}{@render tools()}{/if}
</div>
