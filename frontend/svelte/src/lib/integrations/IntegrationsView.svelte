<script lang="ts">
  import "./IntegrationsView.css";
  import {
    createIntegrationsController,
    type IntegrationConnectionSummary,
    type IntegrationsSnapshot,
    type IntegrationsState,
  } from "./integrations-api.ts";
  import {
    createIntegrationCatalogController,
    type IntegrationCatalogProvider,
    type IntegrationCatalogState,
  } from "./integrations-workspace-api.ts";
  import {
    buildProviderCards, connectionsFor, filterProviderCards, providerTone,
    INTEGRATION_CATEGORIES, type IntegrationCategoryId,
  } from "./integrations-catalog.ts";
  import { scopeConnections, userFacets, userHue, userInitials } from "./integrations-filters.ts";
  import IntegrationProviderDetail from "./IntegrationProviderDetail.svelte";
  import ProviderLogo from "./ProviderLogo.svelte";
  import ComposioSessionPanel from "./ComposioSessionPanel.svelte";
  import IntegrationTransferPanel from "./IntegrationTransferPanel.svelte";
  import ConvexSnapshotsPanel from "./ConvexSnapshotsPanel.svelte";
  import { deleteWinStateKey } from "../shell/window-feature-state.ts";

  let { role = null, winId }: { role?: "viewer" | "operator" | "owner" | null; winId?: string } = $props();

  let view = $state<IntegrationsState>({ kind: "loading" });
  let catalog = $state<IntegrationCatalogState>({ kind: "loading" });
  let category = $state<IntegrationCategoryId>("all");
  let searchDraft = $state("");
  let appliedQuery = $state("");
  let userFilter = $state<string | null>(null);
  let selectedId = $state<string | null>(null);
  let showTransfer = $state(false);
  let showSnapshots = $state(false);
  let notice = $state("");
  let controller: ReturnType<typeof createIntegrationsController> | undefined;
  let catalogController: ReturnType<typeof createIntegrationCatalogController> | undefined;

  let isOwner = $derived(role === "owner");

  // Keep the owner list and its server-computed counts across a switch, so the
  // chips stay mounted. Connection rows are only shown for a snapshot that has
  // actually landed; a loading or failed owner never borrows another owner's rows.
  let knownOwners = $state<{ users: IntegrationsSnapshot["users"]; user: string | null }>({ users: [], user: null });
  $effect(() => {
    if (view.kind === "ready") knownOwners = { users: view.snapshot.users, user: view.snapshot.user };
  });
  let connections = $derived<IntegrationConnectionSummary[]>(view.kind === "ready" ? view.snapshot.connections : []);
  let profiles = $derived(knownOwners.users);
  let providers = $derived.by<IntegrationCatalogProvider[]>(() => (catalog.kind === "ready" ? catalog.providers : []));

  let facets = $derived.by(() => userFacets(profiles, connections));
  let scopedConnections = $derived.by(() => scopeConnections(connections, null));
  let cards = $derived.by(() => filterProviderCards(buildProviderCards(providers, scopedConnections), category, appliedQuery));
  let selectedProvider = $derived.by<IntegrationCatalogProvider | null>(
    () => providers.find((provider) => provider.id === selectedId) ?? null,
  );
  let connectedTotal = $derived.by(() => scopedConnections.length);
  // The server resolves exactly one credential owner per snapshot, so the console
  // never claims a cross-owner total. `showingOwner` is the owner the visible rows
  // belong to: the loaded owner, or the owner being requested while a load runs.
  let showingOwner = $derived.by(() => (view.kind === "ready" ? view.snapshot.user : (userFilter ?? knownOwners.user)));
  let activeUserLabel = $derived.by(() => {
    const id = showingOwner;
    if (!id) return "the resolved default owner";
    return facets.find((facet) => facet.id === id)?.label ?? id;
  });
  let composioConnections = $derived(scopedConnections.filter((row) => row.provider === "composio"));
  let convexConnections = $derived(scopedConnections.filter((row) => row.provider === "convex"));
  let profileNames = $derived.by<string[]>(() => facets.map((facet) => facet.id));

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (catalog.kind !== "ready" || view.kind !== "ready") return catalog.kind === "error" ? "error" : view.kind === "error" ? "error" : "loading";
    if (providers.length === 0) return "empty";
    return cards.length === 0 ? "no-filter-matches" : "ready";
  });

  let summary = $derived.by(() => {
    const users = facets.length;
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    if (view.kind !== "ready") return `${plural(providers.length, "provider", "providers")} · ${plural(users, "credential user", "credential users")}`;
    return `${plural(providers.length, "provider", "providers")} · ${plural(connectedTotal, "connection", "connections")} for ${activeUserLabel} · ${plural(users, "credential user", "credential users")}`;
  });

  export function refresh() {
    if (!isOwner) return;
    notice = "";
    void controller?.refresh(userFilter ?? undefined);
    void catalogController?.refresh();
  }

  function submitSearch() {
    appliedQuery = searchDraft.trim();
    selectedId = null;
  }

  function clearSearch() {
    searchDraft = "";
    appliedQuery = "";
  }

  function pickUser(id: string | null) {
    userFilter = id;
    selectedId = null;
    // Load that owner on demand. A null id asks the server for the resolved
    // default owner, which is the only owner this snapshot view ever unions to.
    void controller?.refresh(id ?? undefined);
  }

  function openProvider(id: string) {
    selectedId = selectedId === id ? null : id;
  }

  function closeDetail() {
    selectedId = null;
  }

  function onChanged(message: string, owner?: string) {
    notice = message;
    // Never let a late result repaint a different owner. If the operator switched
    // while the write was in flight, the notice names what changed and where, but
    // no cross-owner fetch is issued.
    if (owner && showingOwner && owner !== showingOwner) {
      notice = `${message} It belongs to ${owner}; the console is showing ${activeUserLabel}.`;
      return;
    }
    void controller?.refresh(owner ?? userFilter ?? undefined);
  }

  $effect(() => {
    if (!isOwner) {
      controller?.dispose();
      catalogController?.dispose();
      controller = undefined;
      catalogController = undefined;
      selectedId = null;
      showTransfer = false;
      showSnapshots = false;
      deleteWinStateKey(winId, "integrations.snapshot.source");
      deleteWinStateKey(winId, "integrations.snapshot.restore");
      return;
    }
    const nextConnections = createIntegrationsController((s) => { view = s; });
    const nextCatalog = createIntegrationCatalogController((s) => { catalog = s; });
    controller = nextConnections;
    catalogController = nextCatalog;
    void nextConnections.refresh();
    void nextCatalog.refresh();
    return () => {
      nextConnections.dispose();
      nextCatalog.dispose();
      if (controller === nextConnections) controller = undefined;
      if (catalogController === nextCatalog) catalogController = undefined;
    };
  });
</script>

<section class="int-console" aria-labelledby="integrations-title" aria-busy={view.kind === "loading"} data-integrations-state={stateTag}>
  <header class="int-hero">
    <div class="int-hero-brand">
      <span class="int-hero-mark" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false">
          <path d="M7 17V7l10 10V7" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" />
        </svg>
      </span>
      <div class="int-hero-text">
        <h2 id="integrations-title">Integrations</h2>
        <p class="int-hero-sub">{summary}</p>
      </div>
    </div>
    {#if isOwner}
      <div class="actions int-hero-actions">
        <button type="button" disabled={view.kind === "loading"} onclick={refresh}>
          {view.kind === "loading" ? "Loading..." : "Refresh"}
        </button>
        <button type="button" aria-expanded={showTransfer} onclick={() => { showTransfer = !showTransfer; }}>
          {showTransfer ? "Hide transfer" : "Transfer"}
        </button>
        <button type="button" aria-expanded={showSnapshots} onclick={() => { showSnapshots = !showSnapshots; }}>
          {showSnapshots ? "Hide snapshots" : "Convex snapshots"}
        </button>
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to view providers, configure credentials and open transfer previews. Sign in from an
      Owner device to manage integrations.
    </p>
  {:else}
    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
    {#if showSnapshots && view.kind === "ready"}
      <ConvexSnapshotsPanel users={view.snapshot.users} initialUser={view.snapshot.user} {winId} onClose={() => { showSnapshots = false; }} />
    {/if}
    {#if view.kind === "error"}<p class="feedback error" role="alert">{view.message}</p>{/if}
    {#if catalog.kind === "error"}<p class="feedback error" role="alert">{catalog.message}</p>{/if}

    <form class="int-searchbar" role="search" onsubmit={(event) => { event.preventDefault(); submitSearch(); }}>
      <span class="int-search-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" focusable="false">
          <circle cx="11" cy="11" r="6" fill="none" stroke="currentColor" stroke-width="2" />
          <path d="m16 16 5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
      </span>
      <label class="int-visually-hidden" for="integrations-search">Search integrations</label>
      <input
        id="integrations-search"
        type="search"
        bind:value={searchDraft}
        placeholder="Search provider, connection, user or missing field"
        autocomplete="off"
      />
      <button type="submit" class="primary int-search-submit">Search</button>
      {#if searchDraft || appliedQuery}
        <button type="button" class="int-search-clear" onclick={clearSearch}>Clear</button>
      {/if}
    </form>

    {#if appliedQuery}
      <p class="int-applied" role="status">
        Showing matches for "{appliedQuery}" · {cards.length} provider{cards.length === 1 ? "" : "s"}
      </p>
    {/if}

    <div class="int-users" role="group" aria-label="Credential owner">
      {#each facets as facet (facet.id)}
        <button
          type="button"
          class="int-user"
          aria-pressed={showingOwner === facet.id}
          style={`--hue:${userHue(facet.id)}`}
          onclick={() => pickUser(facet.id)}
        >
          <span class="int-avatar" aria-hidden="true">{userInitials(facet.id)}</span>
          <span class="int-user-name">{facet.label}</span>
          {#if facet.isDefault}<span class="int-user-tag">default</span>{/if}
          <span class="int-count">{facet.connectionCount}</span>
        </button>
      {/each}
    </div>
    <p class="int-scope-note" role="note">
      Showing {activeUserLabel}. The console loads one credential owner at a time; switching reloads their connections.
    </p>

    <div class="int-tabs" role="tablist" aria-label="Provider categories">
      {#each INTEGRATION_CATEGORIES as tab (tab.id)}
        <button
          type="button"
          role="tab"
          aria-selected={category === tab.id}
          class:primary={category === tab.id}
          onclick={() => { category = tab.id; }}
        >{tab.label}</button>
      {/each}
    </div>

    <div role="status" aria-live="polite">
      {#if view.kind === "loading"}
        <p>Loading {activeUserLabel === "the resolved default owner" ? "the resolved default owner" : activeUserLabel}'s connections...</p>
      {:else if view.kind === "error"}
        <p>Connections for {activeUserLabel} could not be loaded. The error above is not an empty result; retry before assuming this owner has no connections.</p>
      {:else if catalog.kind === "loading"}
        <p>Loading the provider catalog...</p>
      {:else if providers.length === 0}
        <p>No integration providers are registered for this installation.</p>
      {:else if cards.length === 0}
        <p>
          No providers match {appliedQuery ? `"${appliedQuery}"` : "this filter"} for {activeUserLabel}.
        </p>
      {:else if connectedTotal === 0}
        <p class="int-scope-note">No saved connections for {activeUserLabel} yet. Open a provider below to add one.</p>
      {/if}
      {#if view.kind === "ready" && catalog.kind === "ready" && providers.length > 0 && cards.length > 0}
        <ul class="int-grid" aria-label="Integration providers">
          {#each cards as card (card.id)}
            <li class="int-card" data-tone={providerTone(card)}>
              <button
                type="button"
                class="int-card-hit"
                aria-pressed={selectedId === card.id}
                aria-expanded={selectedId === card.id}
                onclick={() => openProvider(card.id)}
              >
                <span class="int-card-top">
                  <ProviderLogo providerId={card.id} label={card.title} />
                  <span class="int-card-id">
                    <strong>{card.title}</strong>
                    <span class="int-card-code">{card.id}</span>
                  </span>
                  <span class="pill" data-tone={card.connected > 0 ? (card.healthy ? "ok" : "warn") : "neutral"}>
                    {card.connected > 0 ? `${card.connected} connected` : "not connected"}
                  </span>
                </span>
                <span class="int-card-desc">{card.description}</span>
                <span class="int-card-meta">
                  {card.methods} method{card.methods === 1 ? "" : "s"} · {card.sources.join(", ")}
                </span>
                {#if card.connected > 0}
                  <span class="int-card-mcp">{card.connected} MCP pointer{card.connected === 1 ? "" : "s"}</span>
                {/if}
                {#if card.missing.length > 0}
                  <span class="int-card-warn">Missing: {card.missing.join(", ")}</span>
                {/if}
              </button>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    {#if selectedProvider}
      <IntegrationProviderDetail
        provider={selectedProvider}
        connections={connectionsFor(selectedProvider.id, scopedConnections)}
        users={profileNames}
        owner={showingOwner}
        onClose={closeDetail}
        {onChanged}
      />
    {/if}

    {#if convexConnections.length > 1}
      <p class="int-hint">
        {convexConnections.length} Convex connections share one provider. Cloud and self-hosted deployments are a
        project dimension, not separate cards.
      </p>
    {/if}

    {#if composioConnections.length > 0}
      <ComposioSessionPanel connections={composioConnections} />
    {/if}

    {#if showTransfer}
      <IntegrationTransferPanel onClose={() => { showTransfer = false; }} />
    {/if}
  {/if}
</section>
