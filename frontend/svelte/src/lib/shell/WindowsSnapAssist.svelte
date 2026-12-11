<script lang="ts">
  import type { WindowRect, WindowState } from "./window-store.ts";

  let {
    rect,
    windows,
    onPick,
    onDismiss,
  }: {
    rect: WindowRect;
    windows: readonly WindowState[];
    onPick: (id: string) => void;
    onDismiss: () => void;
  } = $props();

  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") onDismiss();
  }
</script>

<svelte:window onkeydown={onKey} />

{#if windows.length > 0}
  <section
    class="snap-assist"
    style:left={`${rect.x}px`}
    style:top={`${rect.y}px`}
    style:width={`${rect.w}px`}
    style:height={`${rect.h}px`}
    aria-label="Snap Assist"
  >
    <h2>Choose a window</h2>
    <ul>
      {#each windows as win (win.id)}
        <li>
          <button type="button" onclick={() => onPick(win.id)}>{win.title}</button>
        </li>
      {/each}
    </ul>
    <button type="button" class="dismiss" onclick={onDismiss}>Leave empty</button>
  </section>
{/if}

<style>
  .snap-assist {
    position: absolute;
    z-index: 180;
    display: flex;
    flex-direction: column;
    gap: 8px;
    box-sizing: border-box;
    padding: 16px;
    overflow: auto;
    border: 1px solid var(--border);
    border-radius: 8px;
    background: var(--panel-solid);
    color: var(--text);
  }
  h2 { margin: 0; font-size: 13px; font-weight: 600; }
  ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
  button {
    width: 100%;
    min-height: 36px;
    border: 0;
    border-radius: 4px;
    background: var(--fill);
    color: var(--text);
    text-align: left;
    padding: 0 12px;
  }
  button:hover, button:focus-visible { background: color-mix(in srgb, var(--accent) 18%, var(--fill)); }
  .dismiss { text-align: center; background: transparent; color: var(--muted); }
</style>
