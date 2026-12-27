<script lang="ts">
  import "./jellykit.css";
  import JellykitAttribution from "./JellykitAttribution.svelte";
  import JellykitHubView from "./JellykitHubView.svelte";
  import {
    filterJellykitTools,
    jellykitToolsForView,
    jellykitViewMeta,
  } from "./jellykit-catalog.ts";
  import type { JellykitViewId, JellykitViewMeta } from "./jellykit-types.ts";
  import {
    fixedViewForApp,
    nextKeyboardIndex,
    parseInitialJellykitView,
    readJellykitWinState,
    writeJellykitWinState,
  } from "./jellykit-view-state.ts";

  let {
    winId,
    appId = "jellykit",
    initialCategory,
    onCategoryPathChange,
    onOpenCategoryWindow,
  }: {
    winId?: string;
    appId?: string;
    initialCategory?: unknown;
    onCategoryPathChange?: (category: string) => void;
    onOpenCategoryWindow?: (view: JellykitViewMeta) => void;
  } = $props();

  let fixedView = $derived(fixedViewForApp(appId));
  let fallbackView = $derived(parseInitialJellykitView(appId, initialCategory));

  let activeView = $state<JellykitViewId | null>(null);
  let query = $state("");
  let selectedSlug = $state<string | null>(null);
  let hydratedKey = $state<string | null>(null);
  let searchEl = $state<HTMLInputElement | null>(null);
  let itemRefs: Array<HTMLButtonElement | null> = [];

  $effect(() => {
    const key = `${winId ?? appId}:${fallbackView ?? "hub"}`;
    if (hydratedKey !== key) {
      const saved = readJellykitWinState(winId, fallbackView);
      activeView = fixedView ?? saved.activeView;
      query = saved.query;
      selectedSlug = saved.selectedSlug;
      hydratedKey = key;
      return;
    }
    writeJellykitWinState(winId, { activeView: fixedView ?? activeView, query, selectedSlug });
  });

  let currentView = $derived<JellykitViewId | null>(fixedView ?? activeView);
  let meta = $derived(currentView ? jellykitViewMeta(currentView) : null);
  let categoryTools = $derived(currentView ? jellykitToolsForView(currentView) : []);
  let filteredTools = $derived(filterJellykitTools(categoryTools, query));
  let selectedTool = $derived.by(() => {
    if (!selectedSlug) return null;
    return categoryTools.find((tool) => tool.slug === selectedSlug) ?? null;
  });
  let searchId = $derived(`jk-search-${winId ?? appId}`);

  function switchCategory(viewId: JellykitViewId | null) {
    if (fixedView) return;
    if (onCategoryPathChange) return onCategoryPathChange(viewId ?? "");
    activeView = viewId;
    query = "";
    selectedSlug = null;
  }

  function clearSearch() {
    query = "";
    searchEl?.focus();
  }

  function handleListKeydown(event: KeyboardEvent) {
    if (filteredTools.length === 0) return;
    const currentIndex = filteredTools.findIndex((tool) => tool.slug === selectedSlug);
    const nextIndex = nextKeyboardIndex(currentIndex, filteredTools.length, event.key);
    if (nextIndex === null) return;
    event.preventDefault();
    const target = filteredTools[nextIndex];
    selectedSlug = target.slug;
    itemRefs[nextIndex]?.focus();
  }
</script>

<section
  class="jk-root"
  data-jellykit-app={appId}
  data-jellykit-view={currentView ?? "hub"}
  aria-label={meta ? `Jellykit ${meta.title}` : "Jellykit Tools"}
>
  {#if meta && currentView}
    <header class="jk-head">
      <div class="jk-head-main">
        {#if !fixedView}
          <button type="button" class="jk-btn" onclick={() => switchCategory(null)}>
            All categories
          </button>
        {/if}
        <h2 class="jk-title">{meta.title}</h2>
        <span class="jk-badge">{meta.count} {meta.count === 1 ? "tool" : "tools"}</span>
      </div>
      <div class="jk-head-actions">
        <a
          class="jk-ext-link"
          href={meta.officialUrl}
          target="_blank"
          rel="noopener noreferrer"
          referrerpolicy="no-referrer"
          data-jellykit-official-link="true"
        >
          {meta.isMediaSubset ? "Media on Jellykit" : `${meta.shortLabel} on Jellykit`}
          <svg class="jk-ext-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M6 3h7v7M13 3 6.5 9.5M11 9.5V13H3V5h3.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </a>
      </div>
    </header>

    {#if categoryTools.length > 0}
      <div class="jk-toolbar">
        <div class="jk-search-wrap">
          <label class="sr-only" for={searchId}>Search {meta.title}</label>
          <input
            id={searchId}
            bind:this={searchEl}
            type="search"
            class="jk-search-input"
            placeholder={`Search ${meta.shortLabel} tools...`}
            autocomplete="off"
            spellcheck={false}
            bind:value={query}
            onkeydown={(event) => {
              if (event.key === "Escape" && query) {
                event.preventDefault();
                clearSearch();
              } else if (event.key === "ArrowDown" && filteredTools.length > 0) {
                event.preventDefault();
                selectedSlug = filteredTools[0].slug;
                itemRefs[0]?.focus();
              }
            }}
          />
          {#if query}
            <button type="button" class="jk-btn" onclick={clearSearch}>Clear</button>
          {/if}
        </div>
        <p class="jk-status" role="status">
          Showing {filteredTools.length} of {categoryTools.length} tools
        </p>
      </div>
    {/if}

    {#if selectedTool}
      <div class="jk-selected" data-jellykit-selected={selectedTool.slug}>
        <div class="jk-selected-meta">
          <p class="jk-selected-title">{selectedTool.label}</p>
          <p class="jk-selected-url">{selectedTool.url}</p>
          {#if selectedTool.crossCategory}
            <div class="jk-selected-tags">
              {#each selectedTool.categories as cat (cat)}
                <span class="jk-badge">/{cat}/</span>
              {/each}
            </div>
          {/if}
        </div>
        <a
          class="jk-primary-link"
          href={selectedTool.url}
          target="_blank"
          rel="noopener noreferrer"
          referrerpolicy="no-referrer"
          data-jellykit-selected-open="true"
        >
          Open {selectedTool.label}
          <svg class="jk-ext-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
            <path d="M6 3h7v7M13 3 6.5 9.5M11 9.5V13H3V5h3.5" stroke-linecap="round" stroke-linejoin="round" />
          </svg>
        </a>
      </div>
    {/if}

    {#if categoryTools.length === 0}
      <div class="jk-empty" role="status" data-jellykit-empty="category">
        <p>No subtools are currently listed in {meta.shortLabel}.</p>
        <div class="jk-empty-actions">
          <a
            class="jk-primary-link"
            href={meta.officialUrl}
            target="_blank"
            rel="noopener noreferrer"
            referrerpolicy="no-referrer"
          >
            Open {meta.shortLabel} on Jellykit
            <svg class="jk-ext-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
              <path d="M6 3h7v7M13 3 6.5 9.5M11 9.5V13H3V5h3.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </a>
          {#if !fixedView}
            <button type="button" class="jk-btn" onclick={() => switchCategory(null)}>Back to categories</button>
          {/if}
        </div>
      </div>
    {:else if filteredTools.length === 0}
      <div class="jk-empty" role="status" data-jellykit-empty="search">
        <p>No {meta.shortLabel} tools match "{query.trim()}".</p>
        <div class="jk-empty-actions">
          <button type="button" class="jk-btn" onclick={clearSearch}>Clear search</button>
          {#if !fixedView}
            <button type="button" class="jk-btn" onclick={() => switchCategory(null)}>Back to categories</button>
          {/if}
        </div>
      </div>
    {:else}
      <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
      <ul
        class="jk-grid"
        aria-label={`${meta.title} directory`}
        onkeydown={handleListKeydown}
      >
        {#each filteredTools as tool, index (tool.slug)}
          <li class="jk-card" class:selected={selectedSlug === tool.slug} data-jellykit-tool={tool.slug}>
            <button
              bind:this={itemRefs[index]}
              type="button"
              class="jk-card-select"
              aria-pressed={selectedSlug === tool.slug}
              onclick={() => { selectedSlug = tool.slug; }}
            >
              <span class="jk-card-label">{tool.label}</span>
              <span class="jk-card-sub">{tool.slug}</span>
            </button>
            <a
              class="jk-open-link"
              href={tool.url}
              target="_blank"
              rel="noopener noreferrer"
              referrerpolicy="no-referrer"
              aria-label={`Open ${tool.label} on Jellykit in a new tab`}
              data-jellykit-open={tool.slug}
            >
              Open
              <svg class="jk-ext-icon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
                <path d="M6 3h7v7M13 3 6.5 9.5M11 9.5V13H3V5h3.5" stroke-linecap="round" stroke-linejoin="round" />
              </svg>
            </a>
          </li>
        {/each}
      </ul>
    {/if}
  {:else}
    <JellykitHubView
      {winId}
      {query}
      onQueryChange={(next) => { query = next; }}
      onSelectView={(viewId) => switchCategory(viewId)}
      onOpenWindow={onOpenCategoryWindow}
    />
  {/if}

  <JellykitAttribution />
</section>
