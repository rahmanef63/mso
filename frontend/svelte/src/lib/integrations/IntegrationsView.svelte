<script lang="ts">
  import { untrack } from "svelte";
  import "./IntegrationsView.css";
  import "./IntegrationsMobile.css";
  import "./ConnectionDirectory.css";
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
    buildProviderCards,
    connectedProviderCards,
    connectionsFor,
    filterProviderCards,
    type IntegrationCategoryId,
    type ProviderStatus,
  } from "./integrations-catalog.ts";
  import { scopeConnections, userFacets } from "./integrations-filters.ts";
  import {
    canNavBack,
    canNavForward,
    clearIntegrationsWinState,
    createNavHistory,
    currentNavRoute,
    loadIntegrationsWinState,
    navBack,
    navForward,
    pushNavRoute,
    resetNavOnOwnerSwitch,
    saveIntegrationsWinState,
    type IntegrationsNavHistory,
    type IntegrationsSection,
  } from "./integrations-view-state.ts";
  import IntegrationWorkspaceRail from "./IntegrationWorkspaceRail.svelte";
  import IntegrationSidebar from "./IntegrationSidebar.svelte";
  import IntegrationDirectory from "./IntegrationDirectory.svelte";
  import IntegrationProviderDetail from "./IntegrationProviderDetail.svelte";
  import ComposioSessionPanel from "./ComposioSessionPanel.svelte";
  import IntegrationTransferPanel from "./IntegrationTransferPanel.svelte";
  import ConvexSnapshotsPanel from "./ConvexSnapshotsPanel.svelte";
  import OwnerRoutingPanel from "./OwnerRoutingPanel.svelte";
  import DemoLoginsPanel from "./DemoLoginsPanel.svelte";
  import { GOOGLE_APP_PROVIDER } from "./integrations-google-schema.ts";
  import {
    deepLinkKey, deepLinkRoute, googleReturnNotice, type IntegrationsDeepLink,
  } from "./integrations-deep-link.ts";
  import { getWinState, setWinState } from "../shell/window-feature-state.ts";
  import { deleteWinStateKey } from "../shell/window-feature-state.ts";
  import type { MobileNavSpec } from "../shell/shell-design.ts";

  let {
    role = null,
    winId,
    deepLink = null,
    onMobileNavChange,
  }: {
    role?: "viewer" | "operator" | "owner" | null;
    winId?: string;
    /** An address this window was opened with, such as `/integrations?provider=…`. */
    deepLink?: IntegrationsDeepLink | null;
    onMobileNavChange?: (nav: MobileNavSpec | null) => void;
  } = $props();

  const restored = untrack(() => loadIntegrationsWinState(winId));
  // A link is applied once per window: a restored layout carries it again, and
  // re-applying it would undo whatever the operator did since.
  const LINK_KEY = "integrations.link";
  const initialLink = untrack(() =>
    deepLink && getWinState(winId, LINK_KEY, "") !== deepLinkKey(deepLink) ? deepLink : null);
  let appliedLink = untrack(() => (deepLink ? deepLinkKey(deepLink) : ""));
  if (initialLink) untrack(() => setWinState(winId, LINK_KEY, appliedLink));

  let view = $state<IntegrationsState>({ kind: "loading" });
  let catalog = $state<IntegrationCatalogState>({ kind: "loading" });
  let history = $state<IntegrationsNavHistory>(
    createNavHistory((initialLink && deepLinkRoute(initialLink)) ?? restored.route));
  let category = $state<IntegrationCategoryId>(restored.category);
  let status = $state<ProviderStatus>("all");
  let searchDraft = $state("");
  let appliedQuery = $derived(searchDraft.trim());
  let userFilter = $state<string | null>(initialLink ? (initialLink.user ?? null) : restored.userFilter);
  let notice = $state(initialLink ? googleReturnNotice(initialLink) : "");
  let focus = $state<{ provider: string; connection: string } | null>(
    initialLink?.provider && initialLink.connection ? { provider: initialLink.provider, connection: initialLink.connection } : null);
  let demoCwd = $state<string | null>(initialLink?.cwd ?? null);
  let controller: ReturnType<typeof createIntegrationsController> | undefined;
  let catalogController: ReturnType<typeof createIntegrationCatalogController> | undefined;
  let knownOwners = $state<{ users: IntegrationsSnapshot["users"]; user: string | null }>({ users: [], user: null });

  let isOwner = $derived(role === "owner");
  let route = $derived(currentNavRoute(history));
  let connections = $derived<IntegrationConnectionSummary[]>(view.kind === "ready" ? view.snapshot.connections : []);
  let profiles = $derived(knownOwners.users);
  let providers = $derived.by<IntegrationCatalogProvider[]>(() => (catalog.kind === "ready" ? catalog.providers : []));

  // Keep the owner list and its server-computed counts across a switch, so the
  // rail stays mounted. Connection rows are only shown for a snapshot that has
  // actually landed; a loading or failed owner never borrows another owner's rows.
  let showingOwner = $derived.by(() => (view.kind === "ready" ? view.snapshot.user : (userFilter ?? knownOwners.user)));

  let facets = $derived.by(() => {
    const base = userFacets(profiles, connections);
    if (view.kind !== "ready") return base;
    const loadedUser = view.snapshot.user;
    return base.map((facet) =>
      facet.id === loadedUser ? { ...facet, connectionCount: connections.length } : facet,
    );
  });

  let scopedConnections = $derived.by(() => scopeConnections(connections, null));
  let allCards = $derived.by(() => buildProviderCards(providers, scopedConnections));
  let connectedOnly = $derived(route.kind === "section" && route.section === "connected");
  let filteredCards = $derived.by(() => connectedOnly
    ? filterProviderCards(connectedCards, "all", appliedQuery)
    : filterProviderCards(allCards, category, appliedQuery, status));
  let connectedCards = $derived.by(() => connectedProviderCards(allCards));

  let selectedProvider = $derived.by<IntegrationCatalogProvider | null>(() =>
    route.kind === "provider" ? (providers.find((p) => p.id === route.providerId) ?? null) : null,
  );

  let providerScopeReady = $derived(
    view.kind === "ready" || (view.kind === "loading" && !!knownOwners.user && knownOwners.user === showingOwner),
  );

  // The server resolves exactly one credential owner per snapshot, so the console
  // never claims a cross-owner total. `showingOwner` is the owner the visible rows
  // belong to: the loaded owner, or the owner being requested while a load runs.
  let activeUserLabel = $derived.by(() => {
    const id = showingOwner;
    if (!id) return "the resolved default owner";
    return facets.find((f) => f.id === id)?.label ?? id;
  });

  let googleApps = $derived(connectionsFor(GOOGLE_APP_PROVIDER, scopedConnections));
  let composioConnections = $derived(scopedConnections.filter((row) => row.provider === "composio"));
  let profileNames = $derived.by<string[]>(() => facets.map((facet) => facet.id));
  let showsDirectory = $derived(
    route.kind === "section" && (route.section === "apps" || route.section === "connected"),
  );

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (catalog.kind !== "ready" || view.kind !== "ready") {
      return catalog.kind === "error" || view.kind === "error" ? "error" : "loading";
    }
    if (providers.length === 0) return "empty";
    return filteredCards.length === 0 ? "no-filter-matches" : "ready";
  });

  $effect(() => {
    if (view.kind === "ready") knownOwners = { users: view.snapshot.users, user: view.snapshot.user };
  });

  $effect(() => {
    if (!isOwner) return;
    saveIntegrationsWinState(winId, { route, category, userFilter });
  });

  $effect(() => {
    if (!onMobileNavChange) return;
    if (isOwner && route.kind === "provider" && selectedProvider && providerScopeReady) {
      onMobileNavChange({ title: selectedProvider.title, backLabel: "Connections", onBack: handleBack });
    } else {
      onMobileNavChange(null);
    }
    return () => onMobileNavChange(null);
  });

  $effect(() => {
    if (!isOwner) {
      controller?.dispose();
      catalogController?.dispose();
      controller = undefined;
      catalogController = undefined;
      knownOwners = { users: [], user: null };
      userFilter = null;
      searchDraft = "";
      notice = "";
      history = createNavHistory();
      category = "all";
      status = "all";
      view = { kind: "loading" };
      catalog = { kind: "loading" };
      clearIntegrationsWinState(winId);
      deleteWinStateKey(winId, "integrations.snapshot.source");
      deleteWinStateKey(winId, "integrations.snapshot.restore");
      return;
    }
    const nextConnections = createIntegrationsController((s) => { view = s; });
    const nextCatalog = createIntegrationCatalogController((s) => { catalog = s; });
    controller = nextConnections;
    catalogController = nextCatalog;
    // The initial owner is read once so this effect only depends on `isOwner`.
    void nextConnections.refresh(untrack(() => userFilter) ?? undefined);
    void nextCatalog.refresh();
    return () => {
      nextConnections.dispose();
      nextCatalog.dispose();
      if (controller === nextConnections) controller = undefined;
      if (catalogController === nextCatalog) catalogController = undefined;
    };
  });

  // A link that arrives while the window is open (the address bar, or the Google
  // callback landing again) moves the open console to it.
  $effect(() => {
    const link = deepLink;
    if (!link || !isOwner) return;
    const key = deepLinkKey(link);
    if (key === untrack(() => appliedLink)) return;
    appliedLink = key;
    setWinState(winId, LINK_KEY, key);
    untrack(() => applyLink(link));
  });

  function applyLink(link: IntegrationsDeepLink) {
    clearSearch();
    status = "all";
    category = "all";
    userFilter = link.user ?? null;
    notice = googleReturnNotice(link);
    focus = link.provider && link.connection ? { provider: link.provider, connection: link.connection } : null;
    demoCwd = link.cwd ?? null;
    const target = deepLinkRoute(link);
    if (target) history = pushNavRoute(history, target);
    void controller?.refresh(userFilter ?? undefined);
  }

  export function refresh() {
    if (!isOwner) return;
    notice = "";
    void controller?.refresh(userFilter ?? undefined);
    void catalogController?.refresh();
  }

  function pickUser(id: string) {
    if (id === showingOwner && view.kind !== "error") return;
    clearSearch();
    status = "all";
    category = "all";
    userFilter = id;
    notice = "";
    focus = null;
    demoCwd = null;
    // Provider detail and the composio session belong to the workspace that opened
    // them, so a switch drops them instead of leaving a stale view under a new owner.
    history = resetNavOnOwnerSwitch(history);
    void controller?.refresh(id);
  }

  function handleUserCreated(id: string, label: string) {
    clearSearch();
    status = "all";
    category = "all";
    userFilter = id;
    history = createNavHistory({ kind: "section", section: "apps" });
    notice = `Workspace ${label} created.`;
    void controller?.refresh(id);
  }

  /** A rename, duplicate or delete moves the console to the owner that now holds the work. */
  function onOwnerChanged(message: string, nextOwner: string | null, originalOwner: string) {
    if (!isOwner) return;
    if (showingOwner !== originalOwner) {
      notice = message;
      return;
    }
    clearSearch();
    userFilter = nextOwner;
    notice = message;
    void controller?.refresh(nextOwner ?? undefined);
  }

  function openProvider(id: string) {
    history = pushNavRoute(history, { kind: "provider", providerId: id });
  }

  function openSection(section: IntegrationsSection) {
    history = pushNavRoute(history, { kind: "section", section });
  }

  function closeDetail() {
    history = pushNavRoute(history, { kind: "section", section: "apps" });
  }

  function handleBack() {
    history = canNavBack(history) ? navBack(history) : createNavHistory({ kind: "section", section: "apps" });
  }

  function handleForward() {
    history = navForward(history);
  }

  function onSearchDraftChange(value: string) {
    searchDraft = value;
  }

  function clearSearch() {
    searchDraft = "";
  }

  function onChanged(message: string, owner?: string) {
    if (!isOwner) return;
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
</script>

<section
  class="int-console"
  aria-labelledby="integrations-title"
  aria-busy={isOwner && view.kind === "loading"}
  data-integrations-state={stateTag}
>
  {#if !isOwner}
    <div class="int-owner-gate">
      <h2 id="integrations-title">Connections</h2>
      <p class="feedback pending" role="status">
        Owner role is required to view providers, configure credentials and open transfer previews. Sign in from an
        Owner device to manage connections.
      </p>
    </div>
  {:else}
    <div class="int-shell">
      <IntegrationWorkspaceRail
        {facets}
        activeOwner={showingOwner}
        loading={view.kind === "loading"}
        onSelectOwner={pickUser}
        onUserCreated={handleUserCreated}
      />

      <IntegrationSidebar
        {route}
        {connectedCards}
        totalProviders={providers.length}
        hasComposio={composioConnections.length > 0}
        {activeUserLabel}
        onSelectSection={openSection}
        onSelectProvider={openProvider}
      />

      <div class="int-main">
        {#if !showsDirectory}
          <h2 id="integrations-title" class="int-visually-hidden">Connections</h2>
          <p class="int-scope-note" role="status">
            Showing {activeUserLabel}.<span class="int-scope-extra">{" "}Switching workspaces reloads connections.</span>
          </p>
        {/if}

        {#if notice || view.kind === "error" || catalog.kind === "error"}
          <div class="int-notices">
            {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
            {#if view.kind === "error"}<p class="feedback error" role="alert">{view.message}</p>{/if}
            {#if catalog.kind === "error"}<p class="feedback error" role="alert">{catalog.message}</p>{/if}
            {#if !showsDirectory && (view.kind === "error" || catalog.kind === "error")}
              <button type="button" onclick={refresh}>Retry</button>
            {/if}
          </div>
        {/if}

        {#if route.kind === "provider"}
          {#if selectedProvider && providerScopeReady}
            {#key `${showingOwner ?? ""}:${selectedProvider.id}`}
              <IntegrationProviderDetail
                provider={selectedProvider}
                connections={connectionsFor(selectedProvider.id, scopedConnections)}
                users={profileNames}
                owner={showingOwner}
                canBack={canNavBack(history)}
                canForward={canNavForward(history)}
                onBack={handleBack}
                onForward={handleForward}
                onClose={closeDetail}
                {onChanged}
                {googleApps}
                focusConnection={focus?.provider === selectedProvider.id ? focus.connection : null}
                onOpenProvider={openProvider}
              />
            {/key}
          {:else if view.kind === "loading" || catalog.kind === "loading"}
            <p class="int-scope-note" role="status">Loading provider details...</p>
          {:else if view.kind !== "error" && catalog.kind !== "error"}
            <p class="int-hint">This provider is no longer available.</p>
            <button type="button" onclick={closeDetail}>Browse apps</button>
          {/if}
        {:else if route.kind === "section" && route.section === "snapshots"}
          {#if view.kind === "ready"}
            <ConvexSnapshotsPanel
              users={view.snapshot.users}
              initialUser={view.snapshot.user}
              {winId}
              onClose={() => openSection("apps")}
            />
          {:else if view.kind === "loading"}
            <p class="int-scope-note" role="status">Loading Convex snapshots for {activeUserLabel}...</p>
          {/if}
        {:else if route.kind === "section" && route.section === "owner"}
          {#if view.kind === "ready"}
            <OwnerRoutingPanel snapshot={view.snapshot} {onChanged} {onOwnerChanged} />
          {:else if view.kind === "loading"}
            <p class="int-scope-note" role="status">Loading {activeUserLabel}...</p>
          {/if}
        {:else if route.kind === "section" && route.section === "demo"}
          {#if view.kind === "ready"}
            <DemoLoginsPanel owner={view.snapshot.user} bindings={view.snapshot.bindings ?? []} initialCwd={demoCwd}
              onChanged={(message) => { notice = message; }} />
          {:else if view.kind === "loading"}
            <p class="int-scope-note" role="status">Loading {activeUserLabel}...</p>
          {/if}
        {:else if route.kind === "section" && route.section === "transfer"}
          <IntegrationTransferPanel onClose={() => openSection("apps")} />
        {:else if route.kind === "section" && route.section === "composio"}
          <ComposioSessionPanel connections={composioConnections} />
        {:else}
          <IntegrationDirectory
            mode={route.kind === "section" && route.section === "connected" ? "connected" : "apps"}
            {allCards}
            {filteredCards}
            {connectedCards}
            {activeUserLabel}
            category={connectedOnly ? "all" : category}
            bind:status
            {searchDraft}
            viewKind={view.kind}
            catalogKind={catalog.kind}
            {onSearchDraftChange}
            onCategoryChange={(next) => { category = next; }}
            onOpenProvider={openProvider}
            onOpenApps={() => openSection("apps")}
            onRefresh={refresh}
          />
        {/if}
      </div>
    </div>
  {/if}
</section>
