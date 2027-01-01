<script lang="ts">
  import type { PaneId } from "./files-workspace-state.ts";
  let { active, vertical, preview, onChange }: {
    active: PaneId; vertical: boolean; preview: boolean; onChange: (pane: PaneId) => void;
  } = $props();
  let control: HTMLDivElement;
  let width = $state(0), height = $state(0);
  let ratio = $state(50);
  const single = $derived(!preview && (width < 540 || (vertical && height < 380)));
  const min = $derived(Math.min(50, Math.ceil(100 * (vertical ? 160 / height : 260 / width))));
  const bounded = $derived(Math.min(100 - min, Math.max(min, ratio)));
  const clamp = (n: number) => { ratio = Math.min(100 - min, Math.max(min, n)); };

  $effect(() => {
    const main = control.parentElement!;
    const size = new ResizeObserver(([entry]) => {
      width = entry.contentRect.width;
      height = entry.contentRect.height;
    });
    size.observe(main);
    return () => {
      size.disconnect();
      main.removeAttribute("data-pane-layout");
      main.style.removeProperty("--pane-share");
    };
  });
  $effect(() => {
    const main = control.parentElement!;
    main.dataset.paneLayout = preview ? "preview" : single ? active : vertical ? "rows" : "columns";
    main.style.setProperty("--pane-share", bounded + "%");
  });

  function drag(e: PointerEvent & { currentTarget: HTMLElement }) {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return;
    const box = control.parentElement!.getBoundingClientRect();
    clamp(100 * (vertical ? (e.clientY - box.y) / box.height : (e.clientX - box.x) / box.width));
  }
  function resize(e: KeyboardEvent) {
    const keys = vertical ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    if (keys.includes(e.key)) clamp(bounded + (keys[0] === e.key ? -5 : 5));
    else if (e.key === "Home") clamp(min);
    else if (e.key === "End") clamp(100 - min);
    else if (e.key === "Enter") clamp(50);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
</script>

<div bind:this={control} class="pane-layout" data-no-marquee>
  {#if single}
    <div class="pane-switch" role="group" aria-label="Folder panes">
      {#each ["primary", "secondary"] as side}
        <button type="button" aria-label={"Show " + side + " folder"} aria-pressed={active === side}
          onclick={() => onChange(side as PaneId)}>{side === "primary" ? "Primary" : "Secondary"}</button>
      {/each}
    </div>
  {:else if !preview}
    <!-- svelte-ignore a11y_no_noninteractive_tabindex a11y_no_noninteractive_element_interactions -->
    <div class="pane-divider" role="separator" tabindex="0" aria-label="Resize folder panes"
      aria-orientation={vertical ? "horizontal" : "vertical"} aria-valuenow={Math.round(bounded)}
      aria-valuemin={min} aria-valuemax={100 - min} onkeydown={resize} ondblclick={() => clamp(50)}
      onpointerdown={(e) => { if (e.button === 0) { e.currentTarget.setPointerCapture(e.pointerId); e.stopPropagation(); } }}
      onpointermove={drag}></div>
  {/if}
</div>
