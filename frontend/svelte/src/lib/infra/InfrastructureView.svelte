<script lang="ts">
  import "./InfrastructureView.css";
  import {
    type CloudflareZone, type DokployProject, type DoctorResult, type InfraProviderRow,
  } from "./infra-workspace-api.ts";
  import {
    createInfraWorkspaceController, type InfraTab, type InfraWorkspaceState,
  } from "./infra-workspace-controller.ts";
  import {
    createIntegrationCatalogController,
    type IntegrationCatalogProvider,
    type IntegrationCatalogState,
  } from "../integrations/integrations-workspace-api.ts";
  import {
    createIntegrationsController,
    type IntegrationsState,
  } from "../integrations/integrations-api.ts";
  import InfraProviderList from "./InfraProviderList.svelte";
  import InfraSetupDrawer from "./InfraSetupDrawer.svelte";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let view = $state<InfraWorkspaceState>({ kind: "loading", tab: "providers" });
  let catalog = $state<IntegrationCatalogState>({ kind: "loading" });
  let bindings = $state<IntegrationsState>({ kind: "loading" });
  let tab = $state<InfraTab>("providers");
  let filterQuery = $state("");
  let setupId = $state<string | null>(null);
  let notice = $state("");
  const tabs = [["providers", "Providers"], ["dokploy", "Dokploy"], ["cloudflare", "Cloudflare"]] as const;
  let controller: ReturnType<typeof createInfraWorkspaceController> | undefined;
  let catalogController: ReturnType<typeof createIntegrationCatalogController> | undefined;
  let bindingsController: ReturnType<typeof createIntegrationsController> | undefined;

  let isOwner = $derived(role === "owner");
  let providers = $derived.by<InfraProviderRow[]>(() => (view.kind === "ready" ? view.providers : []));
  let projects = $derived.by<DokployProject[]>(() => (view.kind === "ready" ? view.projects : []));
  let zones = $derived.by<CloudflareZone[]>(() => (view.kind === "ready" ? view.zones : []));
  let doctor = $derived.by<DoctorResult[]>(() => view.kind === "ready" ? view.doctor : []);
  let profiles = $derived.by<string[]>(() => (
    bindings.kind === "ready" ? bindings.snapshot.users.map((user) => user.id) : []
  ));
  let catalogProviders = $derived.by<IntegrationCatalogProvider[]>(
    () => (catalog.kind === "ready" ? catalog.providers : []),
  );

  let configuredCount = $derived(providers.filter((row) => row.configured).length);
  let doctorFailures = $derived(doctor.filter((row) => row.ok === false).length);
  let doctorById = $derived.by<Map<string, DoctorResult>>(() => {
    const map = new Map<string, DoctorResult>();
    for (const row of doctor) map.set(row.id, row);
    return map;
  });
  let selectedSetup = $derived.by<IntegrationCatalogProvider | null>(
    () => catalogProviders.find((provider) => provider.id === setupId) ?? null,
  );

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (tab === "providers") return providers.length === 0 ? "empty" : "ready";
    if (tab === "dokploy") return projects.length === 0 ? "empty" : "ready";
    return zones.length === 0 ? "empty" : "ready";
  });

  export function refresh() {
    if (!isOwner) return;
    notice = "";
    setupId = null;
    void controller?.refresh();
    void catalogController?.refresh();
    void bindingsController?.refresh();
  }

  function switchTab(next: InfraTab) {
    if (tab === next) return;
    tab = next;
    setupId = null;
  }

  async function runDiagnostics() {
    if (!controller || !isOwner || view.kind !== "ready" || view.doctorBusy) return;
    notice = "";
    await controller.runDoctor(null);
  }

  function onSetupSaved(message: string) {
    notice = message;
    setupId = null;
    void controller?.refresh();
  }

  function inventoryTone(): "ok" | "danger" {
    return doctorFailures === 0 ? "ok" : "danger";
  }

  $effect(() => {
    if (!isOwner) {
      controller?.dispose();
      catalogController?.dispose();
      bindingsController?.dispose();
      controller = undefined;
      catalogController = undefined;
      bindingsController = undefined;
      setupId = null;
      return;
    }
    const nextInfra = createInfraWorkspaceController((state) => { view = state; });
    const nextCatalog = createIntegrationCatalogController((state) => { catalog = state; });
    const nextBindings = createIntegrationsController((state) => { bindings = state; });
    controller = nextInfra;
    catalogController = nextCatalog;
    bindingsController = nextBindings;
    void nextInfra.refresh();
    void nextCatalog.refresh();
    void nextBindings.refresh();
    return () => {
      nextInfra.dispose();
      nextCatalog.dispose();
      nextBindings.dispose();
      if (controller === nextInfra) controller = undefined;
      if (catalogController === nextCatalog) catalogController = undefined;
      if (bindingsController === nextBindings) bindingsController = undefined;
    };
  });
</script>

<section
  class="infra-view"
  aria-labelledby="infra-title"
  aria-busy={view.kind === "loading"}
  data-infra-state={stateTag}
  data-infra-tab={tab}
>
  <header class="feature-header">
    <div class="infra-title-group">
      <h2 id="infra-title" class="app-title">Infrastructure</h2>
      {#if isOwner && providers.length > 0}
        <span class="pill" data-tone={configuredCount === providers.length ? "ok" : "warn"}>
          {configuredCount} of {providers.length} configured
        </span>
        {#if doctor.length > 0}
          <span class="pill" data-tone={inventoryTone()}>{doctorFailures} failed checks</span>
        {/if}
      {/if}
    </div>
    {#if isOwner}
      <div class="actions">
        <button type="button" disabled={view.kind === "loading" || (view.kind === "ready" && view.doctorBusy)} onclick={refresh}>
          {view.kind === "loading" ? "Loading..." : "Refresh"}
        </button>
        <button type="button" disabled={view.kind !== "ready" || view.doctorBusy} onclick={() => void runDiagnostics()}>
          {view.kind === "ready" && view.doctorBusy ? "Checking..." : "Run diagnostics"}
        </button>
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to inspect providers, deployment inventory and diagnostics. Sign in from an Owner device
      to view infrastructure.
    </p>
  {:else}
    <div class="infra-tabs tabs" role="group" aria-label="Infrastructure views">
      {#each tabs as [id, label]}
        <button type="button" aria-pressed={tab === id} onclick={() => switchTab(id)}>{label}</button>
      {/each}
    </div>

    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}

    <div role="status" aria-live="polite">
      {#if view.kind === "loading"}
        <p>Loading infrastructure providers...</p>
      {:else if view.kind === "error"}
        <p class="feedback error" role="alert">{view.message}</p>
        <div class="actions"><button type="button" onclick={refresh}>Retry</button></div>
      {:else if tab === "providers"}
        <InfraProviderList
          rows={providers}
          {doctorById}
          setupProviders={catalogProviders.map((provider) => provider.id)}
          setupLoading={catalog.kind === "loading"}
          bind:filterQuery
          onSelect={(id) => { setupId = setupId === id ? null : id; }}
        />
        {#if catalog.kind === "error"}<p class="feedback error" role="alert">{catalog.message}</p>{/if}
      {:else if tab === "dokploy"}
        {#if !providers.some((row) => row.id === "dokploy" && row.configured)}
          <p class="infra-meta">Dokploy is not configured. Configure it in the Providers tab first.</p>
        {:else if view.inventoryError}
          <p class="feedback error" role="alert">{view.inventoryError}</p>
        {:else if projects.length === 0}
          <p>No Dokploy projects returned for this connection.</p>
        {:else}
          <ul class="infra-inventory" aria-label="Dokploy projects">
            {#each projects as project (project.projectId)}
              <li><strong>{project.name}</strong><code>{project.projectId}</code></li>
            {/each}
          </ul>
        {/if}
      {:else if !providers.some((row) => row.id === "cloudflare" && row.configured)}
        <p class="infra-meta">Cloudflare is not configured. Configure it in the Providers tab first.</p>
      {:else if view.inventoryError}
        <p class="feedback error" role="alert">{view.inventoryError}</p>
      {:else if zones.length === 0}
        <p>No Cloudflare zones are reachable with this token.</p>
      {:else}
        <ul class="infra-inventory" aria-label="Cloudflare zones">
          {#each zones as zone (zone.id)}
            <li><strong>{zone.name}</strong><code>{zone.id}</code></li>
          {/each}
        </ul>
      {/if}
    </div>

    {#if selectedSetup}
      <InfraSetupDrawer
        provider={selectedSetup}
        users={profiles}
        onClose={() => { setupId = null; }}
        onSaved={onSetupSaved}
      />
    {/if}

    {#if view.kind === "ready" && view.doctorBusy}
      <p role="status">Checking infrastructure providers...</p>
    {:else if doctor.length > 0}
      <div class="infra-doctor" role="status">
        <h3>Diagnostics</h3>
        <ul>
          {#each doctor as row}
            <li data-tone={row.ok === true ? "ok" : row.ok === false ? "danger" : "warn"}>
              <strong>{row.id}</strong> · {row.ok === true ? "Healthy" : row.ok === false ? "Failed" : "Not configured"}
              <p>{row.detail}</p>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
  {/if}
</section>
