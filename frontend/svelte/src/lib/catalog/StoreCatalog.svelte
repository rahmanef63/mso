<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import type { ChromeProfile } from "../shell/chrome-profile.ts";
  import type { ManagedAppsState } from "../managed-apps/managed-apps-api.ts";
  import type { AppStoreState } from "./catalog-api.ts";
  import type { ShellAppRegistryState } from "./catalog-registry-api.ts";
  import type { StoreUpdateCheck } from "./store-updates-api.ts";
  import { CATALOG_CATEGORIES, CATALOG_SORTS } from "./catalog-model.ts";
  import { catalogAppStatus, isInstalled, matchesStoreSection, STORE_SECTIONS } from "./store-app-model.ts";
  import type { StoreAction, StoreApp, StoreFilter, StoreSection } from "./store-app-model.ts";
  import CatalogCardTile from "./CatalogCard.svelte";

  let {
    filter = $bindable(), stateTag, view, managed, registry, cards, visibleCards, sectionCards, updates,
    installedManagedIds, updateFailures, checking, demo, chrome, canRegister, loading, busy,
    actionFor, selectedKey, adding, onSelect, onAdd, onRefresh, onAction, onCheckUpdates, onExtensions,
  }: {
    filter: StoreFilter; stateTag: string; view: AppStoreState; managed: ManagedAppsState; registry: ShellAppRegistryState;
    cards: StoreApp[]; visibleCards: StoreApp[]; sectionCards: StoreApp[]; updates: Map<string, StoreUpdateCheck>;
    installedManagedIds: string; updateFailures: number; checking: boolean; demo: boolean; chrome: ChromeProfile;
    canRegister: boolean; loading: boolean; busy: boolean; actionFor: (card: StoreApp) => StoreAction | undefined;
    selectedKey: string | null; adding: object | null; onSelect: (card: StoreApp) => void; onAdd: () => void;
    onRefresh: () => void; onAction: (card: StoreApp, action?: StoreAction) => void; onCheckUpdates: () => void;
    onExtensions?: () => void;
  } = $props();

  const ids = $props.id();
  let tabFocus = $state<StoreSection | null>(null);
  let installed = $derived(cards.filter(isInstalled).length);
  let updateCount = $derived(cards.filter((card) => matchesStoreSection(card, "updates", updates.get(card.id)?.status ?? undefined)).length);
  let sectionTitle = $derived(filter.section === "discover" ? "Discover apps" : filter.section === "installed" ? "Installed apps" : "Available updates");

  function selectSection(section: StoreSection) {
    tabFocus = section;
    if (filter.section === section) return;
    filter.section = section;
    filter.category = "all";
  }

  function navigateSections(event: KeyboardEvent, index: number) {
    const last = STORE_SECTIONS.length - 1;
    const offsets = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };
    let next: number;
    if (event.key === "Home") next = 0;
    else if (event.key === "End") next = last;
    else if (Object.hasOwn(offsets, event.key)) {
      next = (index + offsets[event.key as keyof typeof offsets] + STORE_SECTIONS.length) % STORE_SECTIONS.length;
    } else return;
    event.preventDefault();
    tabFocus = STORE_SECTIONS[next].id;
    document.getElementById(`${ids}-${tabFocus}`)?.focus();
  }
</script>

<div class="store-layout">
  <div class="commands">
    <label class="search">
      <span class="sr-only">Search apps</span>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><use href="#g-search" /></svg>
      <input type="search" bind:value={filter.query} placeholder="Search apps" />
    </label>
    <div class="tools">
      {#if canRegister}
        <button type="button" class="add" disabled={busy} onclick={onAdd}>
          <svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><use href="#g-plus" /></svg>
          Add app
        </button>
      {/if}
      <button type="button" class="refresh" disabled={loading || busy} onclick={onRefresh}
        aria-label="Refresh app catalog" title="Refresh app catalog">
        <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <path d="M20 11a8 8 0 1 0-2 6m2-12v6h-6" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </button>
    </div>
  </div>

  <div class="store-sections" role="tablist" aria-label="App Store sections"
    onfocusout={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) tabFocus = null; }}>
    {#each STORE_SECTIONS as item, index (item.id)}
      <button type="button" role="tab" id={`${ids}-${item.id}`} aria-selected={filter.section === item.id}
        aria-controls={`${ids}-panel`} tabindex={(tabFocus ?? filter.section) === item.id ? 0 : -1}
        onclick={() => selectSection(item.id)} onkeydown={(event) => navigateSections(event, index)}>
        <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><use href={`#g-${item.icon}`} /></svg>
        {item.label}
        {#if item.id === "installed" && !loading && installed > 0}<span class="count">{installed}</span>{/if}
        {#if item.id === "updates" && updateCount > 0}<span class="count">{updateCount}</span>{/if}
      </button>
    {/each}
  </div>

  <div class="results" role="tabpanel" id={`${ids}-panel`} aria-labelledby={`${ids}-${filter.section}`}>
    <div class="result-heading">
      <h3>{sectionTitle}</h3>
      {#if filter.section === "updates" && installedManagedIds && !demo}
        <button type="button" class="small-action" disabled={checking} onclick={onCheckUpdates}>
          {checking ? "Checking..." : "Check for updates"}
        </button>
      {:else if sectionCards.length > 1}
        <div class="filters">
          <select aria-label="Filter by category" bind:value={filter.category}>
            {#each CATALOG_CATEGORIES as option (option.id)}
              <option value={option.id}>{option.id === "all" ? "All categories" : option.label}</option>
            {/each}
          </select>
          <select aria-label="Sort apps" bind:value={filter.sort}>
            {#each CATALOG_SORTS as option (option.id)}
              <option value={option.id}>{option.label}</option>
            {/each}
          </select>
        </div>
      {/if}
    </div>

    <div class="status-list">
      {#if view.kind === "error"}<p class="feedback error" role="alert">{view.message}</p>{/if}
      {#if managed.kind === "error"}<p class="feedback error" role="alert">{managed.message}</p>{/if}
      {#if registry.kind === "error"}<p class="feedback error" role="alert">{registry.message}</p>{/if}
      {#if registry.kind === "ready" && registry.error && !adding && !selectedKey}
        <p class="feedback error" role="alert">{registry.error}</p>
      {/if}
      {#if registry.kind === "ready" && registry.notice && !adding}
        <p class="feedback ok" role="status">{registry.notice}</p>
      {/if}
      {#if view.kind === "ready" && view.catalog.status !== "remote" && filter.section === "discover"}
        <p class="store-hint" role="status">
          {view.catalog.status === "stale" ? "Showing a saved copy of the remote catalog." : "Remote catalog unavailable. Apps reported by this host appear below."}
        </p>
      {/if}
    </div>

    {#if loading && (cards.length === 0 || filter.section !== "discover" && sectionCards.length === 0)}
      <p class="empty" role="status">Loading app catalog...</p>
    {:else if visibleCards.length}
      <ul class="app-list" aria-label={sectionTitle}>
        {#each visibleCards as card (card.key)}
          {@const action = actionFor(card)}
          {@const status = updates.get(card.id)?.status}
          <CatalogCardTile {card} {chrome} action={action?.label} href={action?.href}
            status={filter.section === "updates" && status
              ? (status.latestVersion ? `Version ${status.latestVersion} available` : "Update available")
              : catalogAppStatus(card) ?? ""}
            onAction={() => onAction(card, action)} onDetails={() => onSelect(card)} />
        {/each}
      </ul>
    {:else if sectionCards.length}
      <NoMatches message="No apps match your search and filters." reset={() => { filter.query = ""; filter.category = "all"; }} />
    {:else if filter.section === "installed"}
      <p class="empty" role="status">{managed.kind === "error" || registry.kind === "error"
        ? "Installed apps could not be verified." : "No apps are installed or connected on this host."}</p>
    {:else if filter.section === "updates"}
      <p class="empty" role="status">{checking ? "Checking available updates..."
        : demo ? "Update checks are unavailable in the offline demo."
        : managed.kind === "error" ? "Installed apps could not be verified."
        : !installedManagedIds ? "Install a managed app to check for updates."
        : updateFailures ? "No updates confirmed yet." : "Your managed apps are up to date."}</p>
    {:else if stateTag !== "error"}
      <p class="empty" role="status">No apps are available in this catalog.</p>
    {/if}
    {#if filter.section === "updates" && !checking && updateFailures > 0}
      <p class="store-hint" role="status">
        {updateFailures === 1 ? "One app has no confirmed update status." : `${updateFailures} apps have no confirmed update status.`}
        Use Check for updates to request the latest status.
      </p>
    {/if}
    {#if onExtensions}
      <div class="store-more">
        <button class="small-action" type="button" onclick={onExtensions}>Browse extensions</button>
      </div>
    {/if}
  </div>
</div>
