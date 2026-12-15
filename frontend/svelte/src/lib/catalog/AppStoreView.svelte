<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import {
    createAppStoreController,
    type AppStoreState,
  } from "./catalog-api.ts";
  import {
    createShellRegistryController,
    type ShellAppRegistry,
    type ShellAppRegistryRow,
    type ShellAppRegistryState,
  } from "./catalog-registry-api.ts";
  import {
    buildCatalogCards,
    CATALOG_CATEGORIES,
    CATALOG_SORTS,
    catalogStatusTone,
    filterCatalogCards,
    sortCatalogCards,
    type CatalogCard,
    type CatalogCategoryId,
    type CatalogSortId,
  } from "./catalog-model.ts";
  import type { ShellAppDraft } from "./catalog-shell-api.ts";
  import type { ConnectedAppManifest } from "./catalog-shell-model.ts";
  import CatalogCardTile from "./CatalogCard.svelte";
  import CatalogDetailDrawer from "./CatalogDetailDrawer.svelte";
  import ConnectAppPanel from "./ConnectAppPanel.svelte";
  import RegisteredAppsList from "./RegisteredAppsList.svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let view = $state<AppStoreState>({ kind: "loading" });
  let registry = $state<ShellAppRegistryState>({ kind: "loading" });
  let filterQuery = $state("");
  let category = $state<CatalogCategoryId>("all");
  let sort = $state<CatalogSortId>("curated");
  let selected = $state<CatalogCard | null>(null);
  let adding = $state(false);
  let controller: ReturnType<typeof createAppStoreController> | undefined;
  let registryController: ReturnType<typeof createShellRegistryController> | undefined;

  let isOwner = $derived(role === "owner");

  let cards = $derived.by<CatalogCard[]>(() =>
    view.kind === "ready" ? buildCatalogCards(view.catalog) : []);

  let spotlight = $derived(cards.find((card) => card.spotlight) ?? null);

  let visibleCards = $derived.by<CatalogCard[]>(() =>
    sortCatalogCards(filterCatalogCards(cards, filterQuery, category), sort));

  let registered = $derived.by<ShellAppRegistry | null>(() =>
    registry.kind === "ready" ? registry.registry : null);

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (cards.length === 0) return "empty";
    return visibleCards.length === 0 ? "no-filter-matches" : "ready";
  });

  export function refresh() {
    if (!isOwner) return;
    void controller?.refresh();
    void registryController?.refresh();
  }

  function launch(url: string) {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
  }

  function connect(draft: ShellAppDraft) {
    void registryController?.connect(draft);
    void controller?.refresh();
  }

  function importManifest(manifest: ConnectedAppManifest, binding: { id: string; url: string; mode: "embed" | "tab" }) {
    void registryController?.importManifest(manifest, binding);
    void controller?.refresh();
  }

  function uninstall(id: string) {
    if (selected?.id === id) selected = null;
    void registryController?.uninstall(id);
    void controller?.refresh();
  }

  function openDetails(id: string) {
    selected = cards.find((card) => card.id === id) ?? null;
  }

  $effect(() => {
    if (!isOwner) {
      controller?.dispose();
      controller = undefined;
      registryController?.dispose();
      registryController = undefined;
      return;
    }
    const nextStore = createAppStoreController((s) => { view = s; });
    const nextRegistry = createShellRegistryController((s) => { registry = s; });
    controller = nextStore;
    registryController = nextRegistry;
    void nextStore.refresh();
    void nextRegistry.refresh();
    return () => {
      nextStore.dispose();
      nextRegistry.dispose();
      if (controller === nextStore) controller = undefined;
      if (registryController === nextRegistry) registryController = undefined;
    };
  });
</script>

<section
  aria-labelledby="app-store-title"
  aria-busy={isOwner && view.kind === "loading"}
  data-app-store-state={stateTag}
>
  <header class="feature-header store-header">
    <div class="store-title-group">
      <h2 id="app-store-title">App Store</h2>
      {#if isOwner && view.kind === "ready"}
        <span
          class="pill"
          data-tone={catalogStatusTone(view.catalog.status)}
          data-catalog-status={view.catalog.status}
        >Catalog: {view.catalog.status}</span>
      {/if}
      {#if isOwner && registered}
        <span class="pill" data-tone="neutral">{registered.apps.length} connected</span>
      {/if}
    </div>
    {#if isOwner}
      <div class="store-actions">
        <button type="button" class="primary" onclick={() => { adding = !adding; }}>
          {adding ? "Hide add app" : "Add app"}
        </button>
        <button type="button" disabled={view.kind === "loading"} onclick={refresh}>
          {view.kind === "loading" ? "Loading..." : "Refresh"}
        </button>
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to browse and manage the App Store catalog. Sign in from an Owner device to inspect available catalog apps.
    </p>
  {:else}
    {#if adding}
      {#if registry.kind === "error"}
        <p class="feedback error" role="alert">{registry.message}</p>
      {:else if registry.kind === "ready"}
        {#if registry.notice}<p class="feedback ok" role="status">{registry.notice}</p>{/if}
        {#if registry.error}<p class="feedback error" role="alert">{registry.error}</p>{/if}
        {#if !registry.registry.configurable}
          <p class="feedback pending" role="status">
            This app list is managed by deployment configuration, so registering or removing apps is disabled here.
          </p>
        {:else}
          <ConnectAppPanel
            registry={registry.registry}
            onCreate={connect}
            onImport={importManifest}
            onCancel={() => { adding = false; }}
          />
        {/if}
      {:else}
        <p class="feedback pending" role="status">Reading registered apps...</p>
      {/if}
    {/if}

    <div role="status" aria-live="polite">
      {#if view.kind === "loading"}
        <p>Loading app catalog...</p>
      {:else if view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
      {:else if cards.length === 0}
        <p>No app catalog entries available ({view.catalog.status}).</p>
      {:else}
        {#if spotlight}
          <article class="spotlight" aria-label="Featured app">
            <span class="spotlight-glyph" aria-hidden="true">{spotlight.title.slice(0, 1).toUpperCase()}</span>
            <div class="spotlight-body">
              <span class="spotlight-kicker">Editor's choice</span>
              <h3>{spotlight.title}</h3>
              <p>{spotlight.summary}</p>
              <div class="spotlight-row">
                <span class="pill" data-tone="ok">{spotlight.kindLabel}</span>
                <span class="spotlight-meta">{spotlight.meta}</span>
              </div>
              <button type="button" onclick={() => { selected = spotlight; }}>View details</button>
            </div>
          </article>
        {/if}

        <div class="store-toolbar">
          <div class="store-search field">
            <label for="app-store-filter">Search apps</label>
            <input
              id="app-store-filter"
              type="search"
              bind:value={filterQuery}
              placeholder="Name, ID, category, or description"
            />
          </div>
          <div class="store-sort field">
            <label for="app-store-sort">Sort by</label>
            <select id="app-store-sort" bind:value={sort}>
              {#each CATALOG_SORTS as option (option.id)}
                <option value={option.id}>{option.label}</option>
              {/each}
            </select>
          </div>
        </div>

        <div class="store-pills" role="group" aria-label="Filter by category">
          {#each CATALOG_CATEGORIES as option (option.id)}
            <button
              type="button"
              class="pill-button"
              class:active={category === option.id}
              aria-pressed={category === option.id}
              onclick={() => { category = option.id; }}
            >{option.label}</button>
          {/each}
        </div>

        {#if visibleCards.length === 0}
          <NoMatches message={`No apps match this search and category filter.`} reset={() => { filterQuery = ""; category = "all"; }} />
        {:else}
          <ul class="store-grid" aria-label="App catalog entries">
            {#each visibleCards as card (card.key)}
              <CatalogCardTile {card} onOpen={(next) => { selected = next; }} />
            {/each}
          </ul>
        {/if}
      {/if}
    </div>

    {#if registered && registered.apps.length > 0}
      <RegisteredAppsList
        registry={registered}
        busy={registry.kind === "ready" && registry.busy}
        onDetails={openDetails}
        onDisable={uninstall}
      />
    {/if}

    <CatalogDetailDrawer
      card={selected}
      registered={(selected ? registered?.apps.find((app) => app.id === selected?.id) : undefined) ?? null}
      configurable={registered?.configurable ?? false}
      busy={registry.kind === "ready" && registry.busy}
      onClose={() => { selected = null; }}
      onLaunch={launch}
      onDisable={uninstall}
    />
  {/if}
</section>

<style>
  .store-header { margin-bottom: 0.75rem; }
  .store-title-group { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; min-width: 0; }
  .store-actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .spotlight {
    display: grid;
    gap: var(--feature-gap, 0.75rem);
    grid-template-columns: auto minmax(0, 1fr);
    align-items: start;
    padding: var(--feature-padding, 1rem);
    margin-bottom: 1rem;
    border: 1px solid color-mix(in srgb, var(--accent) 40%, var(--border));
    border-radius: var(--feature-panel-radius, 0.875rem);
    background: color-mix(in srgb, var(--accent) 10%, var(--panel-solid));
  }
  .spotlight-glyph {
    display: grid;
    place-items: center;
    width: 3.5rem;
    height: 3.5rem;
    border-radius: 1rem;
    background: var(--accent);
    color: var(--accent-text);
    font-size: 1.5rem;
    font-weight: 700;
  }
  .spotlight-body { display: grid; gap: 0.375rem; min-width: 0; justify-items: start; }
  .spotlight-kicker { font-size: 0.6875rem; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: var(--text); }
  .spotlight-body h3 { margin: 0; overflow-wrap: anywhere; font-size: 1.125rem; }
  .spotlight-body p { overflow-wrap: anywhere; margin: 0; font-size: 0.875rem; }
  .spotlight-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .spotlight-meta { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .store-toolbar { display: grid; gap: var(--feature-gap, 0.75rem); grid-template-columns: 1fr; margin-bottom: 0.75rem; }
  .store-search input, .store-sort select { width: 100%; min-width: 0; }
  label { font-size: 0.8125rem; font-weight: 600; color: var(--text); }
  .store-pills { display: flex; flex-wrap: wrap; gap: 0.375rem; margin-bottom: 1rem; }
  .pill-button { min-height: var(--ui-control-height); border-radius: 999px; font-size: 0.8125rem; }
  .pill-button.active { background: var(--accent); color: var(--accent-text); border-color: var(--accent); font-weight: 600; }
  .store-grid { list-style: none; padding: 0; margin: 0; display: grid; gap: var(--feature-gap, 0.75rem); grid-template-columns: 1fr; }
  .pill {
    display: inline-block;
    padding: 0.125rem 0.5rem;
    border: 1px solid var(--border);
    border-radius: 999px;
    font-size: 0.75rem;
    color: var(--muted);
  }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }
  @container feature (min-width: 560px) {
    .spotlight-body { grid-template-columns: minmax(0, 1fr) auto; }
    .spotlight-body > :is(span, h3, p, div) { grid-column: 1; }
    .spotlight-body button { grid-column: 2; grid-row: 1 / 5; align-self: center; }
    .store-toolbar { grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); align-items: end; }
    .store-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @container feature (min-width: 900px) {
    .store-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  }
  @container feature (max-width: 559px) {
    .store-actions { width: 100%; }
    .store-actions button { flex: 1 1 auto; }
    .spotlight-glyph { width: 2.5rem; height: 2.5rem; font-size: 1.125rem; }
  }
</style>
