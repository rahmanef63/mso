<script lang="ts">
  import { canDeliverShelfItem, type ShelfItem } from "./files-shelf.ts";

  let {
    items,
    currentPath,
    busy,
    onDeliver,
    onRemove,
    onClear,
    onClose,
  }: {
    items: readonly ShelfItem[];
    currentPath: string;
    busy: boolean;
    onDeliver: (mode: "copy" | "move") => void;
    onRemove: (path: string) => void;
    onClear: () => void;
    onClose: () => void;
  } = $props();

  let movableCount = $derived(
    items.filter((item) => canDeliverShelfItem(item, currentPath, "move").ok).length,
  );
  let copyableCount = $derived(
    items.filter((item) => canDeliverShelfItem(item, currentPath, "copy").ok).length,
  );
</script>

<section class="files-shelf-bar" aria-label="Drop Zone shelf" data-files-shelf>
  <div class="shelf-head">
    <div class="shelf-title-group">
      <strong>Drop Zone shelf</strong>
      <span class="shelf-sub">
        {#if items.length === 0}
          Select items and click Park to hold them while browsing other folders.
        {:else}
          {items.length} {items.length === 1 ? "item" : "items"} parked
        {/if}
      </span>
    </div>
    <div class="shelf-actions">
      {#if items.length > 0}
        <button
          type="button"
          class="compact-btn primary"
          disabled={busy || movableCount === 0}
          title={movableCount === 0 ? "All parked items are already in this folder" : `Move ${movableCount} item(s) into ${currentPath}`}
          onclick={() => onDeliver("move")}
        >
          Move here ({movableCount})
        </button>
        <button
          type="button"
          class="compact-btn"
          disabled={busy || copyableCount === 0}
          onclick={() => onDeliver("copy")}
        >
          Copy here ({copyableCount})
        </button>
        <button type="button" class="compact-btn" disabled={busy} onclick={onClear}>
          Clear
        </button>
      {/if}
      <button type="button" class="compact-btn" aria-label="Hide shelf" onclick={onClose}>
        Hide
      </button>
    </div>
  </div>

  {#if items.length > 0}
    <ul class="shelf-chip-list">
      {#each items as item (item.path)}
        <li class="shelf-chip" title={item.path}>
          <span class="badge-chip">{item.kind === "dir" ? "DIR" : "FILE"}</span>
          <span class="shelf-chip-name">{item.name}</span>
          <button
            type="button"
            class="shelf-chip-remove"
            aria-label={`Remove ${item.name} from shelf`}
            disabled={busy}
            onclick={() => onRemove(item.path)}
          >
            x
          </button>
        </li>
      {/each}
    </ul>
  {/if}
</section>
