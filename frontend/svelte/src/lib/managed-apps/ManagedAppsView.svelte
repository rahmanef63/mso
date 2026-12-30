<script lang="ts">
  import "./inventory.css";
  import NoMatches from "../shell/NoMatches.svelte";
  import { onMount } from "svelte";
  import AppCard from "./AppCard.svelte";
  import AppDetailDrawer from "./AppDetailDrawer.svelte";
  import DiscoveryPanel from "./DiscoveryPanel.svelte";
  import { describeError } from "./appdeck-detail";
  import { createAppDeckOverview, initialOverviewState } from "./appdeck-overview";
  import { runLifecycle, type LifecycleAction } from "./appdeck-api";
  import {
    filterApps, OVERVIEW_TABS, tabCounts, tunnelsLabel, tunnelsSummary, type OverviewTab,
  } from "./appdeck-view";
  import type { ManagedAppItem, ManagedAppsState } from "./managed-apps-api";

  let overview: ReturnType<typeof createAppDeckOverview> | undefined;
  const empty = initialOverviewState();
  let apps = $state<ManagedAppsState>({ kind: "loading" });
  let discovery = $state(empty.discovery);
  let tunnels = $state(empty.tunnels);
  let tab = $state<OverviewTab>("all");
  let query = $state("");
  let selectedId = $state<string | null>(null);
  let refreshing = $state(false);
  const lifetime = new AbortController();
  let quickBusy = $state<string | null>(null);
  let quickError = $state<string | null>(null);

  let visible = $derived(apps.kind === "ready" ? filterApps(apps.apps, tab, query) : []);
  let counts = $derived(tabCounts(apps.kind === "ready" ? apps.apps : []));
  let selected = $derived.by<ManagedAppItem | null>(() => {
    if (apps.kind !== "ready" || !selectedId) return null;
    return apps.apps.find((app) => app.id === selectedId) ?? null;
  });
  let tunnelText = $derived(
    tunnels.kind === "ready" ? tunnelsLabel(tunnelsSummary(tunnels.data.tunnels), tunnels.data.sshAvailable) : "SSH tunnels not checked",
  );
  let stateTag = $derived.by(() => {
    if (apps.kind !== "ready") return apps.kind;
    if (apps.apps.length === 0) return "empty";
    return visible.length === 0 ? "no-filter-matches" : "ready";
  });

  export function refresh() {
    void overview?.refresh();
  }

  function openApp(id: string) {
    selectedId = selectedId === id ? null : id;
  }

  function closeApp() {
    selectedId = null;
  }

  function applyOverview() {
    if (!overview) return;
    const next = overview.state.apps;
    // Keep the drawer, job poller and focus target mounted while re-reading.
    refreshing = next.kind === "loading" && !!selectedId && apps.kind === "ready";
    if (!refreshing) apps = next;
    if (next.kind === "error" || (next.kind === "ready" && !next.apps.some(row => row.id === selectedId))) {
      selectedId = null;
    }
    discovery = overview.state.discovery;
    tunnels = overview.state.tunnels;
  }

  onMount(() => {
    overview = createAppDeckOverview(applyOverview);
    overview.refresh();
    return () => { lifetime.abort(); overview?.dispose(); };
  });

  async function quickAction(id: string, action: LifecycleAction) {
    if (quickBusy) return;
    quickBusy = id;
    quickError = null;
    try {
      await runLifecycle(id, action, lifetime.signal);
      if (!lifetime.signal.aborted) overview?.refreshApps();
    } catch (error) {
      quickError = describeError(error);
    } finally {
      quickBusy = null;
    }
  }

  function quickStart(id: string) {
    void quickAction(id, "start");
  }

  function quickStop(id: string) {
    void quickAction(id, "stop");
  }
</script>

<section class="app-inventory" aria-labelledby="managed-apps-title" aria-busy={apps.kind === "loading"} data-managed-apps-state={stateTag}>
  <header class="feature-header">
    <h2 id="managed-apps-title" class="app-title">Managed Apps</h2>
    <div class="head-actions">
      <span class="tunnel-pill" data-tone={tunnels.kind === "error" ? "warn" : "neutral"}>{tunnelText}</span>
      <button disabled={apps.kind === "loading"} onclick={refresh}>
        {apps.kind === "loading" ? "Loading..." : "Refresh"}
      </button>
    </div>
  </header>

  <div class="inventory-controls">
    <div class="tabs" role="group" aria-label="Filter managed apps">
      {#each OVERVIEW_TABS as item (item.id)}
        <button
          type="button"
          id={`deck-tab-${item.id}`}
          aria-pressed={tab === item.id}
          class={tab === item.id ? "active" : ""}
          onclick={() => { tab = item.id; }}
        >
          {item.label}
          <span class="count">{counts[item.id]}</span>
        </button>
      {/each}
    </div>
    <div class="field search">
      <label for="deck-search">Search apps</label>
      <input id="deck-search" type="search" bind:value={query} placeholder="Name, ID, status, or version" />
    </div>
  </div>

  {#if quickError}
    <p class="feedback error" role="alert">{quickError}</p>
  {/if}

  <div role="region" aria-label="Managed applications" aria-live="polite">
    {#if apps.kind === "loading"}
      <p>Loading managed applications...</p>
    {:else if apps.kind === "error"}
      <p class="feedback error" role="alert">{apps.message}</p>
    {:else if apps.apps.length === 0}
      <p>No managed applications reported by the host.</p>
    {:else if visible.length === 0}
      <NoMatches message={`No managed applications match this view.`} reset={() => { query = ""; tab = "all"; }} />
    {:else}
      <ul class="grid" aria-label="Managed applications">
        {#each visible as app (app.id)}
          <li>
            <AppCard
              {app}
              selected={selectedId === app.id}
              busy={quickBusy !== null}
              onopen={openApp}
              onstart={quickStart}
              onstop={quickStop}
            />
          </li>
        {/each}
      </ul>
    {/if}
  </div>

  {#if selected}
    <AppDetailDrawer app={selected} {refreshing} onclose={closeApp} onchanged={() => void overview?.refreshApps()} />
  {/if}

  <DiscoveryPanel
    {discovery}
    {tunnels}
    ondiscover={() => void overview?.discover()}
    ontunnels={() => void overview?.loadTunnels()}
  />
</section>

<style>
  .head-actions { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .head-actions { flex: 1; justify-content: space-between; }
  .head-actions button {
    transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
  }
  .head-actions button:enabled:hover { background: var(--fill); }
  .head-actions button:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
  .tunnel-pill { font-size: .875em; color: var(--muted); flex: 1 1 9rem; }
  .tunnel-pill[data-tone="warn"] { color: var(--warn); }
  .grid {
    list-style: none; display: grid; gap: var(--feature-gap); margin: 0; padding: 0;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 19rem), 1fr));
  }
  .grid li { min-width: 0; display: grid; }
</style>
