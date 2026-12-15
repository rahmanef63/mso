<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import { createAppStoreController, type AppStoreState } from "./catalog-api.ts";
  import { createShellRegistryController, type ShellAppRegistryState } from "./catalog-registry-api.ts";
  import {
    buildCatalogCards, CATALOG_CATEGORIES, CATALOG_SORTS, filterCatalogCards, sortCatalogCards,
    type CatalogCard, type CatalogCategoryId, type CatalogSortId,
  } from "./catalog-model.ts";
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
  let addButton = $state<HTMLButtonElement>();
  let controller: ReturnType<typeof createAppStoreController> | undefined;
  let registryController: ReturnType<typeof createShellRegistryController> | undefined;

  let isOwner = $derived(role === "owner");
  let cards = $derived(view.kind === "ready" ? buildCatalogCards(view.catalog) : []);
  let visibleCards = $derived(sortCatalogCards(filterCatalogCards(cards, filterQuery, category), sort));
  let registered = $derived(registry.kind === "ready" ? registry.registry : null);
  let busy = $derived(registry.kind === "ready" && registry.busy);
  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (cards.length === 0) return "empty";
    return visibleCards.length === 0 ? "no-filter-matches" : "ready";
  });

  export function refresh() {
    if (!isOwner || busy || adding) return;
    void controller?.refresh();
    void registryController?.refresh();
  }

  async function mutate(work: Promise<boolean> | undefined) {
    if (!await work) return false;
    void controller?.refresh();
    return true;
  }

  function uninstall(id: string) {
    selected = null;
    void mutate(registryController?.uninstall(id));
  }

  $effect(() => {
    if (!isOwner) {
      adding = false;
      selected = null;
      view = { kind: "loading" };
      registry = { kind: "loading" };
      return;
    }
    const store = createAppStoreController((s) => { view = s; });
    const list = createShellRegistryController((s) => { registry = s; });
    controller = store;
    registryController = list;
    void store.refresh();
    void list.refresh();
    return () => {
      store.dispose();
      list.dispose();
      controller = undefined;
      registryController = undefined;
    };
  });
</script>

<section aria-labelledby="app-store-title" aria-busy={isOwner && (view.kind === "loading" || busy)} data-app-store-state={stateTag}>
  <header class="feature-header">
    <h2 id="app-store-title" class="app-title">App Store</h2>
    {#if isOwner}
      {#if view.kind === "ready"}
        <span class="source">Catalog · {view.catalog.status}{registered ? ` · ${registered.apps.length} registered` : ""}</span>
      {/if}
      <div class="actions">
        {#if registered?.configurable}
          <button type="button" class="primary" bind:this={addButton} aria-expanded={adding}
            disabled={busy} onclick={() => { adding = !adding; }}>{adding ? "Close form" : "Add app"}</button>
        {/if}
        <button type="button" disabled={view.kind === "loading" || busy || adding} onclick={refresh}>Refresh</button>
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">Sign in from an Owner device to manage the App Store.</p>
  {:else}
    {#if registry.kind === "error"}
      <p class="feedback error" role="alert">{registry.message}</p>
    {:else if registry.kind === "ready"}
      {#if registry.error}<p class="feedback error" role="alert">{registry.error}</p>{/if}
      {#if registry.notice && !adding}<p class="feedback ok" role="status">{registry.notice}</p>{/if}
      {#if !registry.registry.configurable}
        <p class="source">Deployment settings control which apps you can register or remove.</p>
      {:else if adding}
        <ConnectAppPanel
          {busy}
          onCreate={(draft) => mutate(registryController?.connect(draft))}
          onImport={(manifest, binding) => mutate(registryController?.importManifest(manifest, binding))}
          onCancel={() => { adding = false; addButton?.focus(); }}
        />
      {/if}
    {/if}

    {#if view.kind === "loading"}
      <p role="status">Loading app catalog...</p>
    {:else if view.kind === "error"}
      <p class="feedback error" role="alert">{view.message}</p>
    {:else if cards.length === 0}
      <p role="status">No apps available in this catalog.</p>
    {:else}
      <div class="store-toolbar">
        <div class="field">
          <label class="sr-only" for="app-store-filter">Search apps</label>
          <input id="app-store-filter" type="search" bind:value={filterQuery} placeholder="Search apps" />
        </div>
        <div class="field">
          <label class="sr-only" for="app-store-category">Filter by category</label>
          <select id="app-store-category" bind:value={category}>
            {#each CATALOG_CATEGORIES as option (option.id)}
              <option value={option.id}>{option.id === "all" ? "All categories" : option.label}</option>
            {/each}
          </select>
        </div>
        <div class="field">
          <label class="sr-only" for="app-store-sort">Sort by</label>
          <select id="app-store-sort" bind:value={sort}>
            {#each CATALOG_SORTS as option (option.id)}
              <option value={option.id}>{option.label}</option>
            {/each}
          </select>
        </div>
      </div>
      {#if visibleCards.length === 0}
        <NoMatches message="No apps match these filters." reset={() => { filterQuery = ""; category = "all"; }} />
      {:else}
        <ul class="utility-group" aria-label="App catalog entries">
          {#each visibleCards as card (card.key)}
            <CatalogCardTile {card} onOpen={(next) => { selected = next; }} />
          {/each}
        </ul>
      {/if}
    {/if}

    {#if registered?.apps.length}
      <RegisteredAppsList registry={registered} busy={busy || adding}
        catalog={cards} onDetails={(next) => { selected = next; }} onDisable={uninstall} />
    {/if}

    <CatalogDetailDrawer card={selected}
      registered={(selected?.kind === "connected" ? registered?.apps.find((app) => app.id === selected?.id) : null) ?? null}
      configurable={registered?.configurable ?? false} busy={busy || adding}
      onClose={() => { selected = null; }} onDisable={uninstall} />
  {/if}
</section>

<style>
  section { display: grid; align-content: start; gap: var(--feature-gap); min-width: 0; }
  .actions { margin-inline-start: auto; }
  .source { color: var(--muted); margin: 0; font-size: var(--feature-command-type); }
  .store-toolbar { display: grid; gap: var(--feature-gap); grid-template-columns: 2fr 1fr 1fr; }
  input, select { width: 100%; min-width: 0; }
  @container feature (max-width: 44rem) {
    .store-toolbar { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .store-toolbar .field:first-child { grid-column: 1 / -1; }
  }
  @container feature (max-width: 21rem) {
    .store-toolbar { grid-template-columns: minmax(0, 1fr); }
  }
</style>
