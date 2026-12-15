<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import {
    groupProviderCards, INTEGRATION_CATEGORIES, providerTone,
    type IntegrationCategoryId, type IntegrationProviderCard, type ProviderStatus,
  } from "./integrations-catalog.ts";
  import ProviderLogo from "./ProviderLogo.svelte";

  let {
    mode, allCards, filteredCards, connectedCards, activeUserLabel, category,
    status = $bindable(), searchDraft, viewKind, catalogKind,
    onSearchDraftChange, onCategoryChange, onOpenProvider, onOpenApps, onRefresh,
  }: {
    mode: "apps" | "connected";
    allCards: IntegrationProviderCard[];
    filteredCards: IntegrationProviderCard[];
    connectedCards: IntegrationProviderCard[];
    activeUserLabel: string;
    category: IntegrationCategoryId;
    status: ProviderStatus;
    searchDraft: string;
    viewKind: "loading" | "ready" | "error";
    catalogKind: "loading" | "ready" | "error";
    onSearchDraftChange: (value: string) => void;
    onCategoryChange: (next: IntegrationCategoryId) => void;
    onOpenProvider: (providerId: string) => void;
    onOpenApps: () => void;
    onRefresh: () => void;
  } = $props();

  let groups = $derived(mode === "apps" && status === "all" && category === "all" &&
    !searchDraft.trim() && filteredCards.length > 6 ? groupProviderCards(filteredCards) : []);
  let categories = $derived(INTEGRATION_CATEGORIES.filter(
    item => item.id === "all" || item.id === category || allCards.some(card => card.category === item.id),
  ));
  let failed = $derived(viewKind === "error" || catalogKind === "error");
  let pending = $derived(viewKind === "loading" || catalogKind === "loading");

  function clearFilters() {
    status = "all";
    onCategoryChange("all");
    onSearchDraftChange("");
  }
</script>

{#snippet cardRow(card: IntegrationProviderCard)}
  <li class="int-card" data-tone={providerTone(card)}>
    <button type="button" class="int-card-hit" onclick={() => onOpenProvider(card.id)}>
      <ProviderLogo providerId={card.id} label={card.title} size="md" />
      <span class="int-card-id">
        <strong>{card.title}</strong>
        <span class="int-card-desc">{card.description}</span>
        {#if card.connectionLabels?.length}
          <span class="int-saved-label">{card.connectionLabels.slice(0, 2).join(" · ")}{card.connected > 2 ? ` +${card.connected - 2}` : ""}</span>
        {/if}
        {#if card.missing.length}
          <span class="int-card-warn">Missing {card.missing.join(", ")}</span>
        {/if}
      </span>
      <span class="int-card-pill" data-tone={providerTone(card)}>
        {#if card.connected}
          <span>{card.connected} {card.healthy ? "connected" : "saved"}</span>
          {#if !card.healthy}<span class="int-review">Review</span>{/if}
        {:else}
          Connect<span class="sr-only"> not connected</span>
        {/if}
      </span>
    </button>
  </li>
{/snippet}

<div class="int-dir">
  <header class="int-dir-head">
    <div class="int-dir-title-group">
      <h2 id="integrations-title">Connections</h2>
      <p class="int-scope-note" role="status">Showing {activeUserLabel}.</p>
    </div>
    <button type="button" class="int-refresh-btn" disabled={pending} onclick={onRefresh}>
      {failed ? "Retry" : "Refresh"}
    </button>
  </header>

  {#if failed}
    <p class="int-hint">Could not load the connection directory for {activeUserLabel}.</p>
  {:else if pending}
    <p class="int-hint" role="status">Loading providers...</p>
  {:else if !allCards.length}
    <p class="int-hint" role="status">No providers are available in this build.</p>
  {:else if mode === "connected" && connectedCards.length === 0}
    <div class="int-empty-state">
      <p class="int-hint">No connections saved for {activeUserLabel} yet.</p>
      <button type="button" class="int-btn-primary" onclick={onOpenApps}>Browse all apps</button>
    </div>
  {:else}
    <div class="directory-filters" role="group" aria-label="Provider filters">
      <label class="utility-search">
        <span class="sr-only">Search connections</span>
        <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><use href="#g-search" /></svg>
        <input id="integrations-search" type="search" value={searchDraft} autocomplete="off" placeholder="Search apps"
          oninput={(event) => onSearchDraftChange(event.currentTarget.value)} />
      </label>
      {#if mode === "apps"}
        <select aria-label="Provider category" value={category}
          onchange={event => onCategoryChange(event.currentTarget.value as IntegrationCategoryId)}>
          {#each categories as item (item.id)}
            <option value={item.id}>{item.label}</option>
          {/each}
        </select>
        <select aria-label="Connection status" bind:value={status}>
          <option value="all">All statuses</option>
          <option value="ready">Connected</option>
          <option value="review">Needs review</option>
          <option value="available">Not connected</option>
        </select>
      {/if}
    </div>

    {#if !filteredCards.length}
      <NoMatches message="No providers match these filters." reset={clearFilters} />
    {:else}
      <span class="sr-only" role="status">{filteredCards.length} providers</span>
      {#if mode === "apps" && !connectedCards.length}
        <p class="int-scope-note">Select a provider to add your first connection.</p>
      {/if}
      {#if groups.length}
        <div class="int-sections" role="list" aria-label="Connections">
          {#each groups as group (group.id)}
            <section class="int-section" role="listitem" aria-labelledby={`int-cat-${group.id}`}>
              <div class="int-section-head">
                <h3 id={`int-cat-${group.id}`}>{group.label}</h3>
                <span class="int-section-count">{group.total}</span>
              </div>
              <ul class="int-grid utility-group" aria-label={group.label}>
                {#each group.cards as card (card.id)}
                  {@render cardRow(card)}
                {/each}
              </ul>
            </section>
          {/each}
        </div>
      {:else}
        <ul class="int-grid utility-group" aria-label="Connections">
          {#each filteredCards as card (card.id)}
            {@render cardRow(card)}
          {/each}
        </ul>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .directory-filters { display: flex; flex-wrap: wrap; gap: var(--feature-gap); min-width: 0; }
  .utility-search { flex: 1 1 12rem; }
  select { min-width: 0; max-width: 100%; }
  @container integrations (max-width: 46rem) {
    .utility-search { flex-basis: 100%; }
    select { flex: 1 1 8rem; width: 0; }
  }
</style>
