<script lang="ts">
  import {
    categoryLabel,
    groupProviderCards,
    OVERFLOW_CATEGORY_IDS,
    PRIMARY_CATEGORY_IDS,
    providerTone,
    type IntegrationCategoryId,
    type IntegrationProviderCard,
    type ProviderStatus,
  } from "./integrations-catalog.ts";
  import ProviderLogo from "./ProviderLogo.svelte";
  import {
    buildMobileShowcaseCards,
    hasMobileActiveFilter,
    resolveMobileFilterBarLabel,
    resolveMobileFilterChip,
    shortCategoryLabel,
  } from "./integrations-mobile-state.ts";
  import type { IntegrationsSection } from "./integrations-view-state.ts";
  import IntegrationMobileShowcase from "./IntegrationMobileShowcase.svelte";
  import IntegrationMobileFilterMenu from "./IntegrationMobileFilterMenu.svelte";

  let {
    mode,
    allCards,
    filteredCards,
    connectedCards,
    connectedTotal,
    totalProviders,
    userCount,
    activeUserLabel,
    category,
    status = $bindable(),
    searchDraft,
    appliedQuery,
    viewKind,
    catalogKind,
    onSearchDraftChange,
    onSubmitSearch,
    onClearSearch,
    onCategoryChange,
    onOpenProvider,
    onOpenConnected,
    onOpenApps,
    onRefresh,
    hasComposio = false,
    onSelectSection = () => {},
    onRequestCreateWorkspace = () => {},
  }: {
    mode: "apps" | "connected";
    allCards: IntegrationProviderCard[];
    filteredCards: IntegrationProviderCard[];
    connectedCards: IntegrationProviderCard[];
    connectedTotal: number;
    totalProviders: number;
    userCount: number;
    activeUserLabel: string;
    category: IntegrationCategoryId;
    status: ProviderStatus;
    searchDraft: string;
    appliedQuery: string;
    viewKind: "loading" | "ready" | "error";
    catalogKind: "loading" | "ready" | "error";
    onSearchDraftChange: (value: string) => void;
    onSubmitSearch: () => void;
    onClearSearch: () => void;
    onCategoryChange: (next: IntegrationCategoryId) => void;
    onOpenProvider: (providerId: string) => void;
    onOpenConnected: () => void;
    onOpenApps: () => void;
    onRefresh: () => void;
    hasComposio?: boolean;
    onSelectSection?: (section: IntegrationsSection) => void;
    onRequestCreateWorkspace?: () => void;
  } = $props();

  // The parent owns filtering; the unfiltered catalog arrives for parity with
  // the directory contract and backs the "nothing available" branch below.
  let catalogIsEmpty = $derived(allCards.length === 0 && totalProviders === 0);

  let moreOpen = $state(false);
  let moreButton = $state<HTMLButtonElement>();
  let moreWrap = $state<HTMLDivElement | null>(null);
  let mobileListExpanded = $state(false);

  let visibleCards = $derived(
    mode === "connected" ? filteredCards.filter((card) => card.connected > 0) : filteredCards,
  );
  let useGrouped = $derived(mode === "apps" && status === "all" && category === "all" && !appliedQuery && !mobileListExpanded && visibleCards.length > 6);
  let categories = $derived([...PRIMARY_CATEGORY_IDS, ...OVERFLOW_CATEGORY_IDS].filter(
    id => id === "all" || id === category || allCards.some(card => card.category === id),
  ));
  let groups = $derived.by(() => (useGrouped ? groupProviderCards(visibleCards) : []));
  let showcaseCards = $derived(buildMobileShowcaseCards(allCards));
  let mobileFiltered = $derived(hasMobileActiveFilter(mode, category, appliedQuery, mobileListExpanded));
  let mobileChip = $derived(resolveMobileFilterChip(mode, category, mobileListExpanded));
  let mobileBarLabel = $derived(resolveMobileFilterBarLabel(mode, category, appliedQuery, mobileListExpanded));
  let summaryLine = $derived.by(() => {
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    const providers = plural(totalProviders, "provider", "providers");
    const workspaces = plural(userCount, "workspace", "workspaces");
    if (viewKind !== "ready") return `${providers} · ${workspaces}`;
    const connections = plural(connectedTotal, "connection", "connections");
    return `${providers} · ${connections}`;
  });

  function pickCategory(id: IntegrationCategoryId) {
    if (moreOpen) moreButton?.focus();
    moreOpen = false;
    if (id === "all") mobileListExpanded = false;
    onCategoryChange(id);
  }

  function clearMobileFilters() {
    mobileListExpanded = false;
    status = "all";
    onCategoryChange("all");
    onClearSearch();
    if (mode === "connected") onOpenApps();
  }

  function dismissMobileChip() {
    if (!mobileChip) return;
    if (mobileChip.kind === "category") {
      onCategoryChange("all");
    } else if (mobileChip.kind === "connected") {
      onOpenApps();
    } else {
      mobileListExpanded = false;
    }
  }

  function toggleConnectedOnly() {
    if (mode === "connected") {
      onOpenApps();
    } else {
      onOpenConnected();
    }
  }

  function selectFilterSection(section: IntegrationsSection) {
    if (section === "apps") mobileListExpanded = false;
    onSelectSection(section);
  }

  $effect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const node = moreWrap;
      const target = event.target;
      if (node && target instanceof Node && node.contains(target)) return;
      moreOpen = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        moreOpen = false;
        moreButton?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  });
</script>

{#snippet cardRow(card: IntegrationProviderCard)}
  <li class="int-card" data-tone={providerTone(card)}>
    <button type="button" class="int-card-hit" onclick={() => onOpenProvider(card.id)}>
      <ProviderLogo providerId={card.id} label={card.title} size="md" />
      <span class="int-card-id">
        <strong>{card.title}</strong>
        <span class="int-card-desc">
          <span class="int-card-cat" aria-hidden="true">{shortCategoryLabel(card.category)}{" \u00b7 "}</span>{card.description}
        </span>
        {#if card.connectionLabels?.length}
          <span class="int-saved-label">{card.connectionLabels.slice(0, 2).join(" · ")}{card.connected > 2 ? ` +${card.connected - 2}` : ""}</span>
        {/if}
        {#if card.missing.length > 0}
          <span class="int-card-warn">Missing: {card.missing.join(", ")}</span>
        {/if}
      </span>
      <span class="int-card-pill" data-tone={providerTone(card)}>
        {#if card.connected > 0}
          <span class="int-card-pill-desktop-mark" aria-hidden="true">{card.healthy ? "✓" : "!"}</span>
          <span class="int-card-pill-text">{card.connected} {card.healthy ? "connected" : "saved"}</span>
          {#if !card.healthy}<span class="int-review">Review</span>{/if}
          <span class="int-card-pill-icon" aria-hidden="true">
            <svg viewBox="0 0 16 16" fill="none" width="12" height="12" focusable="false">
              <path
                d="M3.5 8.2 6.5 11.2 12.5 5"
                stroke="currentColor"
                stroke-width="2.1"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
          </span>
        {:else}
          <span class="int-card-pill-text">+ Connect<span class="int-visually-hidden"> not connected</span></span>
          <span class="int-card-pill-chevron" aria-hidden="true">&#8250;</span>
        {/if}
      </span>
    </button>
  </li>
{/snippet}

<div class="int-dir">
  <header class="int-dir-head">
    <div class="int-dir-title-group">
      <h2 id="integrations-title">Connections</h2>
      <p class="int-scope-note" role="status">
        Showing {activeUserLabel}. <span class="int-scope-extra">{summaryLine}</span>
      </p>
    </div>
    <div class="int-dir-actions">
      <button
        type="button"
        class="int-connected-btn"
        onclick={mode === "connected" ? onOpenApps : onOpenConnected}
      >
        {#if connectedCards.length > 0}
          <span class="int-avatar-stack" aria-hidden="true">
            {#each connectedCards.slice(0, 4) as item (item.id)}
              <ProviderLogo providerId={item.id} label={item.title} size="sm" />
            {/each}
          </span>
        {/if}
        <span>{mode === "connected" ? "All apps" : `${connectedTotal} connected`}</span>
        <span aria-hidden="true">&#8250;</span>
      </button>
      <button type="button" class="int-refresh-btn" disabled={viewKind === "loading"} onclick={onRefresh}>
        {viewKind === "loading" ? "Loading..." : "Refresh"}
      </button>
    </div>
  </header>

  <div class="int-search-dock">
    <form
      class="int-searchbar"
      role="search"
      onsubmit={(event) => {
        event.preventDefault();
        onSubmitSearch();
      }}
    >
      <span class="int-search-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round">
          <circle cx="11" cy="11" r="6.5"></circle>
          <path d="M16 16l4 4"></path>
        </svg>
      </span>
      {#if mobileChip}
        <button
          type="button"
          class="int-dock-chip"
          aria-label={mobileChip.ariaLabel}
          onclick={dismissMobileChip}
        >
          <span class="int-dock-chip-label">{mobileChip.label}</span>
          <span class="int-dock-chip-x" aria-hidden="true">&#215;</span>
        </button>
      {/if}
      <label class="int-visually-hidden" for="integrations-search">Search connections</label>
      <input
        id="integrations-search"
        type="search"
        value={searchDraft}
        oninput={(event) => onSearchDraftChange(event.currentTarget.value)}
        placeholder="Search apps"
        autocomplete="off"
      />
      <button type="submit" class="int-search-submit">Search</button>
      {#if searchDraft || appliedQuery}
        <button type="button" class="int-search-clear" onclick={onClearSearch}>Clear</button>
      {/if}
    </form>

    <IntegrationMobileFilterMenu
      {mode}
      {category}
      active={mobileFiltered}
      {hasComposio}
      onToggleConnectedOnly={toggleConnectedOnly}
      onSelectCategory={pickCategory}
      onSelectSection={selectFilterSection}
    />
  </div>

  {#if appliedQuery}
    <p class="int-applied" role="status">
      Showing matches for "{appliedQuery}" · {visibleCards.length} provider{visibleCards.length === 1 ? "" : "s"}
    </p>
  {/if}

  {#if mode === "apps"}
    <div class="int-tabs" role="group" aria-label="Provider categories">
      <select class="int-status-select" aria-label="Connection status" bind:value={status}>
        <option value="all">All statuses</option>
        <option value="ready">Connected</option>
        <option value="review">Needs review</option>
        <option value="available">Not connected</option>
      </select>
      {#each categories.slice(0, 4) as tabId (tabId)}
        <button type="button" aria-pressed={category === tabId} onclick={() => pickCategory(tabId)}>
          {categoryLabel(tabId)}
        </button>
      {/each}
      {#each categories.slice(4) as tabId (tabId)}
        <button
          type="button"
          class="int-tab-overflow"
          data-selected={category === tabId ? "true" : "false"}
          aria-pressed={category === tabId}
          onclick={() => pickCategory(tabId)}
        >
          {categoryLabel(tabId)}
        </button>
      {/each}
      {#if categories.length > 4}
      <div class="int-more-wrap" bind:this={moreWrap}>
        <button type="button" bind:this={moreButton} aria-expanded={moreOpen} onclick={() => { moreOpen = !moreOpen; }}>
          More &#8964;
        </button>
        {#if moreOpen}
          <div class="int-more-menu" role="group" aria-label="More categories">
            {#each categories.slice(4) as tabId (tabId)}
              <button type="button" aria-pressed={category === tabId} onclick={() => pickCategory(tabId)}>
                {categoryLabel(tabId)}
              </button>
            {/each}
          </div>
        {/if}
      </div>
      {/if}
    </div>
  {/if}

  {#if mobileFiltered && mobileBarLabel}
    <div class="int-mobile-filter-bar">
      <span class="int-mobile-filter-label">{mobileBarLabel}</span>
      <button
        type="button"
        class="int-mobile-filter-clear"
        aria-label="Clear active filters"
        onclick={clearMobileFilters}
      >
        Clear
      </button>
    </div>
    <button
      type="button"
      class="int-mobile-inset-action"
      onclick={onRequestCreateWorkspace}
    >
      <span aria-hidden="true">+</span>
      <span>Add workspace</span>
    </button>
  {/if}

  <div class="int-dir-body" role="status" aria-live="polite">
    {#if viewKind === "loading"}
      <p class="int-hint">Loading providers...</p>
    {:else if viewKind === "error"}
      <div class="int-empty-state">
        <p class="int-hint">Could not load connections for {activeUserLabel}.</p>
        <button type="button" class="int-btn-primary" onclick={onRefresh}>Retry</button>
      </div>
    {:else if catalogKind === "loading"}
      <p class="int-hint">Loading the provider catalog...</p>
    {:else if catalogKind === "error"}
      <div class="int-empty-state">
        <button type="button" class="int-btn-primary" onclick={onRefresh}>Retry catalog</button>
      </div>
    {:else if catalogIsEmpty}
      <p class="int-hint">No providers are available in this build.</p>
    {:else if mode === "connected" && connectedCards.length === 0}
      <div class="int-empty-state">
        <p class="int-hint">No connections saved for {activeUserLabel} yet.</p>
        <button type="button" class="int-btn-primary" onclick={onOpenApps}>Browse all apps</button>
      </div>
    {:else if visibleCards.length === 0}
      <div class="int-empty-state">
        <p class="int-hint">No providers match the current filters.</p>
        <button
          type="button"
          class="int-btn-primary"
          onclick={() => {
            status = "all";
            onClearSearch();
            onCategoryChange("all");
          }}
        >
          Clear filters
        </button>
      </div>
    {:else}
      {#if mode === "apps" && connectedTotal === 0}
        <p class="int-scope-note">
          No saved connections for {activeUserLabel} yet. Open a provider below to add one.
        </p>
      {/if}
      {#if useGrouped}
        <IntegrationMobileShowcase
          cards={showcaseCards}
          {totalProviders}
          {onOpenProvider}
          onSeeAll={() => { mobileListExpanded = true; }}
        />
        <div class="int-sections" role="list" aria-label="Connections">
          {#each groups as group (group.id)}
            <section class="int-section" role="listitem" aria-labelledby={`int-cat-${group.id}`}>
              <div class="int-section-head">
                <h3 id={`int-cat-${group.id}`}>{group.label}</h3>
                <span class="int-section-count">{group.total}</span>
                <button type="button" class="int-section-all" onclick={() => pickCategory(group.id)}>
                  See all &#8250;
                </button>
              </div>
              <ul class="int-grid" aria-label={group.label}>
                {#each group.cards as card (card.id)}
                  {@render cardRow(card)}
                {/each}
              </ul>
            </section>
          {/each}
        </div>
      {:else}
        <ul class="int-grid" aria-label="Connections">
          {#each visibleCards as card (card.id)}
            {@render cardRow(card)}
          {/each}
        </ul>
      {/if}
    {/if}
  </div>
</div>
