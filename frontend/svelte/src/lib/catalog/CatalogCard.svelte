<script lang="ts">
  import { CATALOG_CATEGORIES, type CatalogCard } from "./catalog-model.ts";

  let { card, onOpen }: { card: CatalogCard; onOpen: (card: CatalogCard) => void } = $props();
  const category = $derived(CATALOG_CATEGORIES.find(item => item.id === card.category)?.label);
</script>

<li data-kind={card.kind} data-category={card.category}>
  <button type="button" class="card-hit" onclick={() => onOpen(card)} aria-label={`Open ${card.title} details`}>
    <span class="card-body">
      <strong>{card.title}</strong>
      <span>{card.summary}</span>
      <small>{card.kindLabel} · {category} · {card.meta}</small>
    </span>
    <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><use href="#g-chevron-right" /></svg>
  </button>
</li>

<style>
  li { min-width: 0; }
  .card-hit {
    display: flex;
    gap: var(--feature-gap);
    align-items: center;
    width: 100%;
    text-align: left;
    padding: var(--feature-padding);
    border: none;
    background: transparent;
    color: var(--text);
  }
  .card-hit:hover { background: var(--fill); }
  .card-hit:focus-visible { outline-offset: -2px; }
  .card-body { flex: 1; display: grid; gap: 0.25rem; min-width: 0; overflow-wrap: anywhere; }
  small { color: var(--muted); font-size: var(--feature-command-type); }
  svg { flex: none; color: var(--muted); }
</style>
