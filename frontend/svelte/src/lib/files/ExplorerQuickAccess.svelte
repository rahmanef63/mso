<script lang="ts">
  import type { FsRoot } from "./files-api.ts";

  let {
    roots,
    currentPath,
    onNavigate,
  }: {
    roots: readonly FsRoot[];
    currentPath: string;
    onNavigate: (path: string) => void;
  } = $props();

  let places = $derived(roots.filter((root) => root.path !== currentPath));
</script>

{#if places.length > 0}
  <section class="quick-access" aria-label="Quick access">
    <h3>Quick access</h3>
    <div class="quick-access-row">
      {#each places as place (place.path)}
        <button type="button" class="quick-access-tile" data-drop-dir={place.path} onclick={() => onNavigate(place.path)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><use href="#g-folder-fill" /></svg>
          <span>{place.label}</span>
        </button>
      {/each}
    </div>
  </section>
{/if}

<style>
  .quick-access { display: grid; gap: 8px; padding: 4px 8px 12px; }
  h3 { margin: 0; font-size: var(--type-headline); font-weight: 600; }
  .quick-access-row { display: flex; flex-wrap: wrap; gap: 8px; }
  .quick-access-tile {
    display: flex;
    align-items: center;
    gap: 10px;
    width: 11.5rem;
    min-height: 52px;
    padding: 8px 12px;
    border: 0;
    border-radius: var(--ui-control-radius);
    background: var(--fill);
    color: var(--text);
    text-align: left;
  }
  .quick-access-tile:hover,
  .quick-access-tile:focus-visible { background: color-mix(in srgb, var(--accent) 16%, var(--fill)); }
  svg { width: 28px; height: 28px; fill: var(--tint); flex: 0 0 auto; }
  span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: var(--type-body); }
</style>
