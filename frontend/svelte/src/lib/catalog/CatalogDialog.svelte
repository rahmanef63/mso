<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, children, onClose, wide = false, busy = false }: {
    title: string;
    children: Snippet;
    onClose: () => void;
    wide?: boolean;
    busy?: boolean;
  } = $props();
  const titleId = $props.id();

  function open(dialog: HTMLDialogElement) {
    const trigger = document.activeElement;
    dialog.showModal();
    return {
      destroy() {
        dialog.close();
        if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
      },
    };
  }
</script>

<dialog class="feature-dialog" class:wide aria-labelledby={titleId} use:open
  oncancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
  onpointerdown={(event) => {
    if (busy || event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
  }}
>
  <header>
    <h3 id={titleId}>{title}</h3>
    <button type="button" disabled={busy} onclick={onClose}>Close</button>
  </header>
  <div class="catalog-content">
    {@render children()}
  </div>
</dialog>

<style>
  dialog { width: 34rem; }
  dialog.wide { width: 64rem; }
  header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--feature-gap);
    border-bottom: var(--feature-rule);
    padding-bottom: var(--feature-gap);
    overflow-wrap: anywhere;
  }
  .catalog-content {
    display: grid;
    gap: var(--feature-gap);
    padding-top: var(--feature-gap);
    overflow-wrap: anywhere;
  }
  .catalog-content :global(:is(h4, p, dl)) { margin: 0; }
  .catalog-content :global(dl) {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(11rem, 100%), 1fr));
    min-width: 0;
  }
  .catalog-content :global(dl > div) { min-width: 0; }
  .catalog-content :global(section) { display: grid; gap: var(--feature-gap); padding: 0; background: transparent; }
  button { transition: background-color var(--dur-fast) var(--ease-standard); }
  button:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
