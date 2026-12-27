<script lang="ts">
  import { jellykitCatalogMetadata, listJellykitViews } from "./jellykit-catalog.ts";
  import type { JellykitViewId, JellykitViewMeta } from "./jellykit-types.ts";

  let {
    winId,
    query,
    onQueryChange,
    onSelectView,
    onOpenWindow,
  }: {
    winId?: string;
    query: string;
    onQueryChange: (next: string) => void;
    onSelectView: (viewId: JellykitViewId) => void;
    onOpenWindow?: (view: JellykitViewMeta) => void;
  } = $props();

  const meta = jellykitCatalogMetadata();
  const allViews = listJellykitViews();

  let searchId = $derived(`jk-hub-search-${winId ?? "hub"}`);
  let needle = $derived(query.trim().toLowerCase());
  let filteredViews = $derived.by(() => {
    if (!needle) return allViews;
    return allViews.filter(
      (v) =>
        v.title.toLowerCase().includes(needle)
        || v.shortLabel.toLowerCase().includes(needle)
        || v.id.includes(needle)
        || v.officialCategoryId.includes(needle),
    );
  });
  let priorityViews = $derived(filteredViews.filter((v) => v.priority));
  let otherViews = $derived(filteredViews.filter((v) => !v.priority));
  let searchEl = $state<HTMLInputElement | null>(null);

  function clearSearch() {
    onQueryChange("");
    searchEl?.focus();
  }
</script>

<header class="jk-head">
  <div class="jk-head-main">
    <h2 class="jk-title">Jellykit Tools</h2>
    <span class="jk-badge">{meta.officialCategoryCount} official categories</span>
  </div>
</header>

<div class="jk-toolbar">
  <div class="jk-search-wrap">
    <label class="sr-only" for={searchId}>Filter Jellykit categories</label>
    <input
      id={searchId}
      bind:this={searchEl}
      type="search"
      class="jk-search-input"
      placeholder="Search categories (PDF, Images, Video, Audio, Developer...)"
      autocomplete="off"
      spellcheck={false}
      value={query}
      oninput={(event) => onQueryChange((event.currentTarget as HTMLInputElement).value)}
      onkeydown={(event) => {
        if (event.key === "Escape" && query) {
          event.preventDefault();
          clearSearch();
        }
      }}
    />
    {#if query}
      <button type="button" class="jk-btn" onclick={clearSearch}>Clear</button>
    {/if}
  </div>
  <p class="jk-status" role="status">Showing {filteredViews.length} of {allViews.length} directory views</p>
</div>

{#if filteredViews.length === 0}
  <div class="jk-empty" role="status">
    <p>No categories match "{query.trim()}".</p>
    <div class="jk-empty-actions">
      <button type="button" class="jk-btn" onclick={clearSearch}>Clear search</button>
    </div>
  </div>
{:else}
  {#if priorityViews.length > 0}
    <div class="jk-hub-section">
      <h3 class="jk-hub-heading">Featured Categories</h3>
      <ul class="jk-hub-grid" aria-label="Featured Jellykit categories">
        {#each priorityViews as view (view.id)}
          <li class="jk-hub-item">
            <button type="button" class="jk-hub-card" data-jk-cat={view.id} onclick={() => onSelectView(view.id)}>
              <span>{view.title}</span>
              <span class="jk-badge">{view.count}</span>
            </button>
            <div class="jk-hub-foot">
              <span>{view.count} {view.count === 1 ? "tool" : "tools"}</span>
              {#if onOpenWindow}
                <button type="button" class="jk-hub-win-btn" onclick={() => onOpenWindow(view)}>New window</button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if otherViews.length > 0}
    <div class="jk-hub-section">
      <h3 class="jk-hub-heading">More Categories</h3>
      <ul class="jk-hub-grid" aria-label="All official Jellykit categories">
        {#each otherViews as view (view.id)}
          <li class="jk-hub-item">
            <button type="button" class="jk-hub-card" data-jk-cat={view.id} onclick={() => onSelectView(view.id)}>
              <span>{view.title}</span>
              <span class="jk-badge">{view.count}</span>
            </button>
            <div class="jk-hub-foot">
              <span>{view.count} {view.count === 1 ? "tool" : "tools"}</span>
              {#if onOpenWindow}
                <button type="button" class="jk-hub-win-btn" onclick={() => onOpenWindow(view)}>New window</button>
              {/if}
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
{/if}
