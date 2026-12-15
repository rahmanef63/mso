<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, children, onClose }: {
    title: string;
    children: Snippet;
    onClose: () => void;
  } = $props();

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

<dialog class="feature-dialog" aria-labelledby="catalog-title" use:open
  oncancel={onClose}
  onpointerdown={(event) => {
    if (event.target !== event.currentTarget) return;
    const box = event.currentTarget.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) onClose();
  }}
>
  <header>
    <h3 id="catalog-title">{title}</h3>
    <button type="button" onclick={onClose}>Close</button>
  </header>
  <div class="catalog-content">
    {@render children()}
  </div>
</dialog>

<style>
  dialog { width: 34rem; }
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
</style>
