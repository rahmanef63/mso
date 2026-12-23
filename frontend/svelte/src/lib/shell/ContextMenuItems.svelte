<script lang="ts">
  import type { ContextMenuAction, ContextMenuItem } from "./context-menu-store";
  import Items from "./ContextMenuItems.svelte";

  /** The items of one menu level. `inline` opens a submenu in place, for screens with no room beside it. */
  let { items, openId, inline, onHover, onSelect }: {
    items: ContextMenuItem[];
    openId: string | null;
    inline: boolean;
    onHover: (item: ContextMenuAction, element: HTMLElement) => void;
    onSelect: (item: ContextMenuAction, element: HTMLElement) => void;
  } = $props();

  let hasCheckColumn = $derived(items.some((item) => item.type !== "sep" && item.checked !== undefined));
</script>

{#each items as item, index (item.type === "sep" ? `sep-${index}` : item.id)}
  {#if item.type === "sep"}
    <div class="ctx-sep" role="separator"></div>
  {:else}
    <button
      type="button"
      class="ctx-item"
      class:danger={Boolean(item.danger)}
      class:checked={Boolean(item.checked)}
      role="menuitem"
      data-menu-item-id={item.id}
      data-checked={item.checked ? "true" : undefined}
      aria-haspopup={item.children ? "menu" : undefined}
      aria-expanded={item.children ? openId === item.id : undefined}
      disabled={Boolean(item.disabled)}
      onpointerenter={(event) => { if (event.pointerType === "mouse") onHover(item, event.currentTarget); }}
      onclick={(event) => onSelect(item, event.currentTarget)}
    >
      {#if hasCheckColumn}
        <span class="ctx-check" aria-hidden="true">
          {#if item.checked}
            <svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">
              <path d="M2.2 6.3 4.8 9 9.8 3.2" />
            </svg>
          {/if}
        </span>
      {/if}
      <span class="ctx-label">
        {item.label}
        {#if item.checked}<span class="sr-only"> (selected)</span>{/if}
      </span>
      {#if item.shortcut}<span class="ctx-shortcut" aria-hidden="true">{item.shortcut}</span>{/if}
      {#if item.children}
        <svg class="ctx-arrow" class:down={inline && openId === item.id} viewBox="0 0 12 12" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4.5 2.5 8 6l-3.5 3.5" />
        </svg>
      {/if}
    </button>
    {#if inline && item.children && openId === item.id}
      <div class="ctx-group" role="menu" aria-label={item.label}>
        <Items items={item.children} openId={null} {inline} {onHover} {onSelect} />
      </div>
    {/if}
  {/if}
{/each}
