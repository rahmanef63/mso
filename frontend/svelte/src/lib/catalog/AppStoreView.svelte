<script lang="ts">
  import { tick, untrack } from "svelte";
  import EmbeddedFrame from "../shell/EmbeddedFrame.svelte";
  import { createManagedAppsController, type ManagedAppItem, type ManagedAppsState } from "../managed-apps/managed-apps-api.ts";
  import type { ChromeProfile } from "../shell/chrome-profile.ts";
  import { getWinState, setWinState } from "../shell/window-feature-state.ts";
  import { resolveApiUrl } from "../shell-bridge.ts";
  import {
    createAppStoreController, type AppStoreState, type ConnectedAppManifest,
  } from "./catalog-api.ts";
  import { createShellRegistryController, type ShellAppRegistryState } from "./catalog-registry-api.ts";
  import { filterCatalogCards, sortCatalogCards } from "./catalog-model.ts";
  import { readStoreUpdates, type StoreUpdateCheck } from "./store-updates-api.ts";
  import {
    buildStoreApps, managedWorkspaceId, matchesStoreSection, registeredLaunchUrl, storeAppAction, type StoreAction, type StoreApp, type StoreFilter,
  } from "./store-app-model.ts";
  import StoreCatalog from "./StoreCatalog.svelte";
  import "./store-layout.css";
  import CatalogDetailDrawer from "./CatalogDetailDrawer.svelte";
  import CatalogDialog from "./CatalogDialog.svelte";

  let { role = null, resolvedChrome = "macos", winId, onOpenApp, demo = false }: {
    role?: "viewer" | "operator" | "owner" | null;
    resolvedChrome?: ChromeProfile;
    winId?: string;
    onOpenApp?: (id: string) => boolean;
    demo?: boolean;
  } = $props();

  const ids = $props.id();
  const defaults: StoreFilter = { section: "discover", query: "", category: "all", sort: "curated" };
  const saved = untrack(() => getWinState(winId, "store.filters", defaults));
  let filter = $state({ ...saved });
  let view = $state<AppStoreState>({ kind: "loading" });
  let managed = $state<ManagedAppsState>({ kind: "loading" });
  let registry = $state<ShellAppRegistryState>({ kind: "loading" });
  let updates = $state<Map<string, StoreUpdateCheck>>(new Map());
  let checking = $state(false);
  let selectedKey = $state<string | null>(null);
  let managing = $state<ManagedAppItem | null>(null);
  let embeddedKey = $state<string | null>(null);
  let adding = $state<{ manifest?: ConnectedAppManifest } | null>(null);
  let updateRequest: AbortController | undefined;
  let controller: ReturnType<typeof createAppStoreController> | undefined;
  let registryController: ReturnType<typeof createShellRegistryController> | undefined;
  let managedController: ReturnType<typeof createManagedAppsController> | undefined;

  let isOwner = $derived(role === "owner");
  let registered = $derived(registry.kind === "ready" ? registry.registry : null);
  let busy = $derived(registry.kind === "ready" && registry.busy);
  let canRegister = $derived(!demo && registered?.configurable === true);
  let loading = $derived(view.kind === "loading" || managed.kind === "loading" || registry.kind === "loading");
  let hostApps = $derived(managed.kind === "ready" ? managed.apps : []);
  let cards = $derived(buildStoreApps(view.kind === "ready" ? view.catalog : null, hostApps, registered?.apps ?? []));
  let sectionCards = $derived(cards.filter((card) => matchesStoreSection(card, filter.section, updates.get(card.id)?.status ?? undefined)));
  let visibleCards = $derived(sortCatalogCards(filterCatalogCards(sectionCards, filter.query, filter.category), filter.sort));
  let selected = $derived(cards.find((card) => card.key === selectedKey));
  let managedSelection = $derived(managing ? hostApps.find((app) => app.id === managing?.id) ?? managing : null);
  let embedded = $derived(cards.find((card) => card.key === embeddedKey));
  let embedUrl = $derived(embedded && embedded.registered?.renderer === "iframe" ? openRegistered(embedded) : undefined);
  let installedManagedIds = $derived(hostApps.filter((app) => app.installed).map((app) => app.id).join(","));
  let updateFailures = $derived([...updates.values()].filter((result) => result.error || result.status?.updateAvailable === null).length);
  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (cards.length === 0 && loading) return "loading";
    if (cards.length === 0 && [view, managed, registry].some((source) => source.kind === "error")) return "error";
    if (cards.length === 0) return "empty";
    return sectionCards.length > 0 && visibleCards.length === 0 ? "no-filter-matches" : "ready";
  });

  export function refresh() {
    if (!isOwner || busy || adding) return;
    void controller?.refresh();
    void registryController?.refresh();
    void managedController?.refresh();
  }

  function checkUpdates(idsToCheck: string, check: boolean) {
    updateRequest?.abort();
    const request = (updateRequest = new AbortController());
    if (!idsToCheck) {
      updates = new Map();
      checking = false;
      return;
    }
    checking = true;
    void readStoreUpdates(idsToCheck.split(","), check, request.signal).then((results) => {
      if (request.signal.aborted) return;
      updates = results;
      checking = false;
    });
  }

  function openRegistered(card: StoreApp): string | undefined {
    const verifiedUrl = registeredLaunchUrl(card.registered);
    if (!verifiedUrl) return;
    return card.registered?.msoSession
      ? resolveApiUrl(`/api/v1/shell-apps/${encodeURIComponent(card.id)}/session?redirect=1`)
      : verifiedUrl;
  }

  function actionFor(card: StoreApp): StoreAction | undefined {
    const action = storeAppAction(card, {
      canRegister, demo, workspaceLauncher: Boolean(onOpenApp),
      update: filter.section === "updates" ? updates.get(card.id)?.status ?? undefined : undefined,
    });
    if (action?.href && card.registered) return { ...action, href: openRegistered(card) };
    return action;
  }

  async function perform(card: StoreApp, action?: StoreAction) {
    if (!action || !isOwner) return;
    const workspace = card.managed ? managedWorkspaceId(card.managed) : null;
    if (action.kind === "open" && workspace && onOpenApp?.(workspace)) {
      selectedKey = null;
      return;
    }
    selectedKey = null;
    await tick();
    if (!isOwner) return;
    if (action.kind === "connect" && canRegister) adding = { manifest: card.manifest };
    else if (action.kind === "open" && card.registered?.renderer === "iframe") embeddedKey = card.key;
    else if (card.managed && !demo) managing = card.managed;
  }

  async function disconnect(id: string) {
    if (!canRegister || busy || !await registryController?.uninstall(id)) return false;
    selectedKey = null;
    return true;
  }

  function refreshManaged() {
    void managedController?.refresh();
  }

  $effect(() => {
    if (!isOwner) {
      selectedKey = null;
      managing = null;
      embeddedKey = null;
      adding = null;
      view = { kind: "loading" };
      managed = { kind: "loading" };
      registry = { kind: "loading" };
      return;
    }
    const store = createAppStoreController((state) => { view = state; });
    const inventory = createManagedAppsController((state) => { managed = state; });
    const registrations = createShellRegistryController((state) => { registry = state; });
    controller = store;
    managedController = inventory;
    registryController = registrations;
    void store.refresh();
    void inventory.refresh();
    void registrations.refresh();
    return () => {
      store.dispose();
      inventory.dispose();
      registrations.dispose();
      controller = undefined;
      managedController = undefined;
      registryController = undefined;
    };
  });

  $effect(() => {
    setWinState(winId, "store.filters", { ...filter });
  });

  $effect(() => {
    if (filter.section === "updates" && isOwner && !demo && managed.kind === "ready") {
      checkUpdates(installedManagedIds, false);
    } else {
      updates = new Map();
      checking = false;
    }
    return () => updateRequest?.abort();
  });
</script>

<section class="mso-app-store" data-profile={resolvedChrome} aria-labelledby={`${ids}-title`}
  aria-busy={isOwner && (loading || busy)} data-app-store-state={stateTag}>
  <header class="feature-header store-heading">
    <h2 class="app-title" id={`${ids}-title`}>App Store</h2>
  </header>
  {#if !isOwner}
    <p class="feedback pending" role="status">Sign in from an Owner device to use the App Store.</p>
  {:else}
    <StoreCatalog bind:filter {stateTag} {view} {managed} {registry} {cards} {visibleCards} {sectionCards} {updates}
      {installedManagedIds} {updateFailures} {checking} {demo} chrome={resolvedChrome} {canRegister} {loading} {busy}
      {actionFor} {selectedKey} {adding} onSelect={(card) => { selectedKey = card.key; }}
      onAdd={() => { adding = {}; }} onRefresh={refresh} onAction={(card, action) => void perform(card, action)}
      onExtensions={onOpenApp ? () => onOpenApp?.("extensions") : undefined}
      onCheckUpdates={() => checkUpdates(installedManagedIds, true)} />

    {#if adding}
      <CatalogDialog title="Add an app" {busy} onClose={() => { adding = null; }}>
        {#if registry.kind === "ready" && registry.error}<p class="feedback error" role="alert">{registry.error}</p>{/if}
        {#await import("./ConnectAppPanel.svelte")}
          <p role="status">Loading connection form…</p>
        {:then { default: ConnectAppPanel }}
          <ConnectAppPanel {busy} initialManifest={adding.manifest}
            onCreate={(draft) => registryController?.connect(draft) ?? Promise.resolve(false)}
            onImport={(manifest, binding) => registryController?.importManifest(manifest, binding) ?? Promise.resolve(false)}
            onCancel={() => { if (!busy) adding = null; }} />
        {:catch}
          <p class="feedback error" role="alert">Could not load the connection form. Reload the workspace and try again.</p>
        {/await}
      </CatalogDialog>
    {:else if managedSelection}
      {#await import("../managed-apps/AppDetailDrawer.svelte")}
        <CatalogDialog title={managedSelection.name} onClose={() => { managing = null; }}>
          <p role="status">Loading app controls…</p>
        </CatalogDialog>
      {:then { default: AppDetailDrawer }}
        <AppDetailDrawer app={managedSelection} allowLoopback={false} refreshing={managed.kind === "loading"}
          onclose={() => { managing = null; refreshManaged(); }} onchanged={refreshManaged} />
      {:catch}
        <CatalogDialog title={managedSelection.name} onClose={() => { managing = null; }}>
          <p class="feedback error" role="alert">Could not load app controls. Reload the workspace and try again.</p>
        </CatalogDialog>
      {/await}
    {:else if embedded && embedUrl}
      <CatalogDialog title={embedded.title} wide onClose={() => { embeddedKey = null; }}>
        <EmbeddedFrame policy="registered-app" src={embedUrl} title={embedded.title} height="min(63dvh, 44rem)" framed />
        <a class="external" href={embedUrl} target="_blank" rel="noopener noreferrer">Open in a new tab</a>
      </CatalogDialog>
    {:else if selected}
      {@const action = actionFor(selected)}
      {#key selected.key}
        <CatalogDetailDrawer card={selected} configurable={canRegister} {busy}
          error={registry.kind === "ready" ? registry.error : null}
          action={action?.label} href={action?.href} onAction={() => void perform(selected, action)}
          onManage={selected.managed && action?.kind === "open" ? () => void perform(selected, { label: "Manage", kind: "manage" }) : undefined}
          onDisable={disconnect} onClose={() => { selectedKey = null; }} />
      {/key}
    {/if}
  {/if}
</section>
