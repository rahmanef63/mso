<script lang="ts">
  import "./AiModelsSection.css";
  import {
    ApiError,
    deleteAiProvider,
    discoverEndpointModels,
    FALLBACK_PROVIDERS,
    providerKeyHint,
    readAiConfig,
    readModelProviders,
    readModelsCatalog,
    saveAiConfig,
    testAiConnection,
    type AiConfig,
    type CatalogModel,
    type ModelProviderSummary,
    type ModelTestResult,
    type TokenSaverMode,
  } from "./settings-extra-api.ts";
  import OAuthConnectCard from "./OAuthConnectCard.svelte";
  import { draftModelForProvider } from "./ai-model-draft.ts";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let isOwner = $derived(role === "owner");
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  // Plain on purpose: the load effect must not depend on its own result.
  let loaded = false;
  let cfg = $state<AiConfig | null>(null);
  let providerCatalog = $state<ModelProviderSummary[]>([...FALLBACK_PROVIDERS]);
  let catalogModels = $state<CatalogModel[]>([]);
  let modelsLoading = $state(false);
  let freeOnly = $state(false);
  let modelFilter = $state("");
  let catalogLimit = $state(40);
  let changingRef = $state("");
  let visibilityAbort: AbortController | undefined;
  const refreshAlfa = () => window.dispatchEvent(new Event("mso:alfa-models"));

  async function updateListing(id?: string, enabled = false) {
    const entry = listing;
    const provider = selectedProvider;
    if (!cfg || !entry || !isOwner || changingRef || saving || entry.status === "unsupported") return;
    if (id && (!canToggle || !entry.models.includes(id))) return;
    if (!id && cfg.offlineDemo) return;
    const ctrl = new AbortController();
    visibilityAbort = ctrl;
    changingRef = id || "@verify";
    actionError = notice = null;
    try {
      const revision = entry.revision;
      await saveAiConfig(id ? { alfaModel: { ref: provider + "/" + id, enabled, revision } }
        : { alfaVerify: { provider, revision } }, ctrl.signal);
    } catch (error) {
      if (!ctrl.signal.aborted) actionError = formatError(error, "Could not confirm access. Verify this account again.");
    } finally {
      // A failed probe invalidates the previous proof too. Never optimistically
      // show a switch result based on a previous account.
      if (!ctrl.signal.aborted) {
        const next = await readAiConfig(ctrl.signal).catch(() => null);
        if (!ctrl.signal.aborted && provider === selectedProvider && listing?.revision === entry.revision) {
          if (next) cfg = next;
          else { cfg = null; loadError = "Refresh AI Models to check the account."; }
        }
        refreshAlfa();
      }
      if (visibilityAbort === ctrl) { visibilityAbort = undefined; changingRef = ""; }
    }
  }

  // Selected BYOK form state
  let selectedProvider = $state("anthropic");
  let selectedModel = $state("");
  let apiKeyInput = $state("");
  let tokenSaver = $state<TokenSaverMode>("off");
  let saving = $state(false);
  let notice = $state<string | null>(null);
  let actionError = $state<string | null>(null);

  // Connection test state
  let testing = $state(false);
  let testResult = $state<ModelTestResult | null>(null);

  // Connected provider disconnect confirm
  let confirmDisconnectId = $state<string | null>(null);

  // Custom BYOK endpoint form
  let customName = $state("");
  let customBaseUrl = $state("");
  let customProtocol = $state<"openai" | "anthropic">("openai");
  let customApiKey = $state("");
  let customModelsText = $state("");
  let discovering = $state(false);
  let discoverNotice = $state<string | null>(null);
  let discoverError = $state<string | null>(null);

  let loadAbort: AbortController | undefined;
  let modelsAbort: AbortController | undefined;

  let mergedProviderOptions = $derived.by(() => {
    const ids = new Set(providerCatalog.map((p) => p.id));
    const extras = (cfg?.providers ?? [])
      .filter((p) => !ids.has(p.id))
      .map((p): ModelProviderSummary => ({
        id: p.id,
        name: p.kind === "custom" ? `${p.id} (Custom)` : p.id,
        catalogId: p.id,
        modelCount: p.models?.length ?? 0,
        freeModelCount: 0,
        freeAgentModelCount: 0,
        recommendedFreeModel: null,
      }));
    return [...providerCatalog, ...extras];
  });

  let selectedConnected = $derived(
    (cfg?.providers ?? []).find((p) => p.id === selectedProvider) ?? null,
  );

  let listing = $derived(selectedConnected?.alfa);
  let canToggle = $derived(listing?.status === "sample" || (listing?.status === "verified" && selectedConnected?.hasKey === true));
  let enabledCount = $derived((listing?.models.length ?? 0) - (listing?.disabled.length ?? 0));
  let alfaFilter = $state("");
  let visibleAlfa = $derived.by(() => {
    const ids = listing?.models ?? [];
    return ids.length <= 6 ? ids : ids.filter(id => id.toLowerCase().includes(alfaFilter.trim().toLowerCase()));
  });
  $effect(() => {
    const expires = listing?.expiresAt;
    if (!expires || !isOwner) return;
    const timer = window.setTimeout(() => {
      const connected = selectedConnected;
      if (connected?.alfa && connected.alfa.expiresAt === expires) {
        connected.alfa = { ...connected.alfa, status: "unverified", models: [], disabled: [], expiresAt: 0 };
        refreshAlfa();
      }
    }, Math.max(1, Math.min(300_000, expires - Date.now())));
    return () => window.clearTimeout(timer);
  });
  let catalogFailed = $state(false);

  let filteredModels = $derived.by(() => {
    const q = modelFilter.trim().toLowerCase();
    if (!q) return catalogModels;
    return catalogModels.filter(
      (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q),
    );
  });

  function formatError(err: unknown, fallback: string): string {
    return err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback;
  }

  async function loadAll() {
    if (!isOwner) return;
    loadAbort?.abort();
    const ctrl = new AbortController();
    loadAbort = ctrl;
    // Only the first load replaces the page: a reload keeps the open forms, sign-in flows and
    // the result of the write that caused it.
    loading = !loaded;
    loadError = null;
    try {
      const [configData, providersData] = await Promise.all([
        readAiConfig(ctrl.signal),
        readModelProviders(ctrl.signal).catch(() => [...FALLBACK_PROVIDERS]),
      ]);
      if (ctrl.signal.aborted) return;
      cfg = configData;
      if (loaded) refreshAlfa();
      loaded = true;
      providerCatalog = providersData.length > 0 ? providersData : [...FALLBACK_PROVIDERS];
      selectedProvider = configData.provider || "anthropic";
      selectedModel = configData.model || "";
      tokenSaver = configData.tokenSaver;
    } catch (err) {
      if (ctrl.signal.aborted) return;
      loadError = formatError(err, "Could not load AI provider settings.");
    } finally {
      if (!ctrl.signal.aborted) loading = false;
    }
  }

  async function loadCatalogFor(provider: string, onlyFree: boolean) {
    if (!isOwner || !provider) return;
    modelsAbort?.abort();
    const ctrl = new AbortController();
    modelsAbort = ctrl;
    catalogLimit = 40;
    catalogFailed = false;
    modelsLoading = true;
    try {
      const rows = await readModelsCatalog(provider, ctrl.signal, fetch, undefined, onlyFree);
      if (ctrl.signal.aborted) return;
      const valid = rows.filter(row => row.provider === provider && row.ref === `${provider}/${row.id}`
        && /^[A-Za-z0-9][A-Za-z0-9._:/[\]-]{0,199}$/.test(row.id) && !row.id.includes(".."));
      catalogModels = [...new Map(valid.map(row => [row.ref, row])).values()];
      if (!selectedModel && catalogModels[0]) {
        selectedModel = catalogModels[0].id;
      }
    } catch {
      if (!ctrl.signal.aborted) { catalogModels = []; catalogFailed = true; }
    } finally {
      if (!ctrl.signal.aborted) modelsLoading = false;
    }
  }

  $effect(() => {
    if (!isOwner) {
      visibilityAbort?.abort();
      loadAbort?.abort();
      modelsAbort?.abort();
      return;
    }
    void loadAll();
    return () => {
      visibilityAbort?.abort();
      loadAbort?.abort();
      modelsAbort?.abort();
    };
  });

  $effect(() => {
    if (!isOwner || loading) return;
    const prov = selectedProvider;
    const onlyFree = freeOnly;
    void loadCatalogFor(prov, onlyFree);
  });

  function handleProviderChange(nextProvider: string) {
    selectedProvider = nextProvider;
    alfaFilter = "";
    modelFilter = "";
    catalogLimit = 40;
    apiKeyInput = "";
    testResult = null;
    notice = null;
    actionError = null;
    selectedModel = draftModelForProvider(cfg, cfg?.providers ?? [], providerCatalog, nextProvider);
  }

  async function handleSaveMain(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwner || saving || changingRef) return;
    saving = true;
    notice = null;
    actionError = null;
    testResult = null;
    try {
      const trimmedKey = apiKeyInput.trim();
      const trimmedModel = selectedModel.trim();
      await saveAiConfig(
        {
          provider: selectedProvider,
          ...(trimmedModel ? { model: trimmedModel } : {}),
          ...(trimmedKey ? { apiKey: trimmedKey } : {}),
        },
        new AbortController().signal,
      );
      apiKeyInput = "";
      notice = "AI provider configuration saved.";
      await loadAll();
    } catch (err) {
      actionError = formatError(err, "Could not save AI configuration.");
    } finally {
      saving = false;
    }
  }

  async function handleTokenSaverChange(event: Event) {
    const select = event.currentTarget as HTMLSelectElement;
    const nextMode = select.value as TokenSaverMode;
    select.value = tokenSaver;
    if (!isOwner || saving || changingRef) return;
    saving = true;
    notice = null;
    actionError = null;
    try {
      await saveAiConfig({ tokenSaver: nextMode }, new AbortController().signal);
      tokenSaver = nextMode;
      notice = "Output style updated.";
    } catch (err) {
      actionError = formatError(err, "Could not save output style.");
    } finally {
      saving = false;
    }
  }

  async function handleTestConnection() {
    if (!isOwner || testing) return;
    testing = true;
    testResult = null;
    actionError = null;
    try {
      testResult = await testAiConnection(new AbortController().signal);
    } catch (err) {
      testResult = { ok: false, error: formatError(err, "Connection test failed.") };
    } finally {
      testing = false;
    }
  }

  async function handleDisconnectProvider(id: string) {
    if (!isOwner || saving || changingRef) return;
    saving = true;
    confirmDisconnectId = null;
    notice = null;
    actionError = null;
    try {
      await deleteAiProvider(id, new AbortController().signal);
      notice = `Disconnected provider "${id}".`;
      await loadAll();
    } catch (err) {
      actionError = formatError(err, "Could not disconnect provider.");
    } finally {
      saving = false;
    }
  }

  async function handleDiscoverCustom() {
    if (!isOwner || discovering) return;
    discoverNotice = null;
    discoverError = null;
    const baseURL = customBaseUrl.trim();
    const apiKey = customApiKey.trim();
    const savedCustom = (cfg?.providers ?? []).find(
      (p) => p.kind === "custom" && p.id === customName.trim().toLowerCase(),
    );
    if (!savedCustom && (!baseURL || !apiKey)) {
      discoverError = "Enter Base URL and API key to discover models before saving.";
      return;
    }
    discovering = true;
    try {
      const res = await discoverEndpointModels(
        savedCustom && !apiKey
          ? { provider: savedCustom.id }
          : { baseURL, apiKey, protocol: customProtocol },
        new AbortController().signal,
      );
      if (!res.ok) {
        discoverError = res.error ?? "Discovery failed.";
        return;
      }
      if (res.models.length === 0) {
        discoverNotice = "Endpoint responded, but returned no model IDs.";
      } else {
        customModelsText = res.models.join(", ");
        discoverNotice = `Discovered ${res.models.length} model(s).`;
      }
    } catch (err) {
      discoverError = formatError(err, "Could not discover models.");
    } finally {
      discovering = false;
    }
  }

  async function handleDiscoverSaved(providerId: string) {
    if (!isOwner || discovering) return;
    discovering = true;
    discoverNotice = null;
    discoverError = null;
    try {
      const res = await discoverEndpointModels({ provider: providerId }, new AbortController().signal);
      if (!res.ok) {
        discoverError = res.error ?? `Discovery failed for ${providerId}.`;
        return;
      }
      discoverNotice = `Discovered ${res.models.length} model(s) on ${providerId}: ${res.models.slice(0, 6).join(", ")}`;
    } catch (err) {
      discoverError = formatError(err, "Could not discover models.");
    } finally {
      discovering = false;
    }
  }

  async function handleSaveCustom(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwner || saving || changingRef) return;
    const name = customName.trim();
    const baseURL = customBaseUrl.trim();
    if (!name || !baseURL) {
      actionError = "Custom provider name and Base URL are required.";
      return;
    }
    saving = true;
    notice = null;
    actionError = null;
    try {
      const models = customModelsText
        .split(/[,\n]/)
        .map((m) => m.trim())
        .filter(Boolean);
      const key = customApiKey.trim();
      await saveAiConfig(
        {
          customProvider: {
            name,
            baseURL,
            protocol: customProtocol,
            ...(key ? { apiKey: key } : {}),
            ...(models.length > 0 ? { models } : {}),
          },
          select: true,
        },
        new AbortController().signal,
      );
      customName = "";
      customBaseUrl = "";
      customApiKey = "";
      customModelsText = "";
      discoverNotice = null;
      notice = `Saved custom provider "${name}".`;
      await loadAll();
    } catch (err) {
      actionError = formatError(err, "Could not save custom provider.");
    } finally {
      saving = false;
    }
  }
</script>

<div
  class="ai-models-section"
  data-ai-settings-state={!isOwner ? "owner-only" : loading ? "loading" : loadError && !cfg ? "error" : "ready"}
>
  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to configure AI providers, model catalogs, and BYOK API keys.
    </p>
  {:else if loading}
    <p class="status-msg" role="status">Loading AI providers and model configuration...</p>
  {:else}
    {#if loadError}
      <div class="feedback error" role="alert">
        <p>{loadError}</p>
        <button type="button" onclick={() => void loadAll()}>Retry</button>
      </div>
    {/if}
  {/if}
  {#if isOwner && !loading && cfg}
    {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
    {#if actionError}<p class="feedback error" role="alert">{actionError}</p>{/if}

    <div class="settings-card provider-head">
      <div class="card-head-row">
        <h3 class="card-heading">Provider</h3>
        <span class="pill" data-tone={canToggle ? "ok" : "warn"}>
          {cfg.offlineDemo && selectedProvider === "demo" ? "Offline sample"
            : canToggle ? "Verified model list" : !selectedConnected?.hasKey ? "Needs connection"
            : selectedConnected?.kind === "oauth" ? "Sign-in configured" : "Key configured"}
        </span>
      </div>
      <div class="field provider-choice">
        <label for="ai-provider-select" class="sr-only">Provider</label>
        <select
          id="ai-provider-select"
          value={selectedProvider}
          disabled={saving || !!changingRef}
          onchange={(e) => handleProviderChange((e.currentTarget as HTMLSelectElement).value)}
        >
          {#each mergedProviderOptions as prov (prov.id)}
            <option value={prov.id}>
              {cfg.providers.some(p => p.id === prov.id && p.hasKey) ? "Configured · " : ""}{prov.name}{prov.freeAgentModelCount > 0 ? ` (${prov.freeAgentModelCount} free)` : ""}
            </option>
          {/each}
        </select>
      </div>
    </div>

    <div class="settings-card alfa-list" aria-busy={!!changingRef}>
      <div class="card-head-row">
        <h3 class="card-heading">Show in Alfa</h3>
        {#if listing && listing.status !== "unsupported" && !cfg.offlineDemo}
          <button type="button" disabled={!!changingRef || saving} onclick={() => void updateListing()}>
            {changingRef === "@verify" ? "Verifying…" : canToggle ? "Verify again" : "Verify models"}
          </button>
        {/if}
      </div>
      {#if listing && canToggle}
        <p class="field-hint" role="status">{enabledCount} of {listing.models.length} on for {selectedProvider}.
          {listing.status === "sample" ? "Offline sample only." : "Account list verified for up to five minutes. No prompt sent."}</p>
        {#if listing.models.length > 6}
          <input type="search" bind:value={alfaFilter} aria-label="Filter verified models" placeholder="Find a verified model" />
        {/if}
        <div class="catalog-list" role="list" aria-label="Alfa models">
          {#each visibleAlfa as id (id)}
            {@const isEnabled = !listing.disabled.includes(id)}
            <div class="model-visibility" role="listitem">
              <span class="model-id">{id}</span>
              <button type="button" role="switch" aria-checked={isEnabled}
                aria-label={`Show ${selectedProvider}/${id} in Alfa`} disabled={!!changingRef || saving}
                onclick={() => void updateListing(id, !isEnabled)}>
                <span class="model-state">{changingRef === id ? "Saving…" : isEnabled ? "On" : "Off"}</span>
                <span class="visibility-track" aria-hidden="true"></span>
              </button>
            </div>
          {:else}
            <p class="status-msg" role="listitem">No matching models. Clear the filter.</p>
          {/each}
        </div>
      {:else if !selectedConnected?.hasKey}
        <p class="field-hint">Save a connection first. Only verified account models can appear in Alfa.</p>
      {:else if !listing || listing.status === "unsupported"}
        <p class="field-hint">Account model verification is unavailable for this connection. You can still configure it below for other workflows.</p>
      {:else}
        <p class="field-hint">Verify the account model list for {selectedProvider}. This request sends no prompt.</p>
      {/if}
    </div>

    <div class="settings-card connection-card">
      <h3 class="card-heading">Default model and connection</h3>
      <form class="form-stack" onsubmit={(e) => void handleSaveMain(e)} novalidate>
        <div class="field-grid">
          <div class="field">
            <label for="ai-model-input">Model ID</label>
            <input
              id="ai-model-input"
              type="text"
              bind:value={selectedModel}
              disabled={saving || !!changingRef}
              placeholder="e.g. claude-sonnet-4-5"
            />
          </div>
          <div class="field">
            <label for="ai-api-key-input">
              API key {selectedConnected?.masked ? `(${selectedConnected.masked})` : ""}
            </label>
            <input
              id="ai-api-key-input"
              aria-describedby="ai-key-guidance"
              type="password"
              autocomplete="new-password"
              spellcheck={false}
              bind:value={apiKeyInput}
              disabled={saving || !!changingRef}
              placeholder={providerKeyHint(selectedProvider)}
            />
          </div>
        </div>
        <p class="field-hint" id="ai-key-guidance">
          Leave blank to keep the saved key.
        </p>

        <div class="action-row">
          <button type="submit" class="primary" disabled={saving || !!changingRef}>
            {saving ? "Saving..." : "Save provider & model"}
          </button>
          <button type="button" disabled={testing || saving || !!changingRef} onclick={() => void handleTestConnection()}>
            {testing ? "Testing..." : "Test active connection"}
          </button>
        </div>

        {#if testResult}
          <p class="feedback" class:ok={testResult.ok} class:error={!testResult.ok} role="status">
            {#if testResult.ok}
              Connection succeeded ({testResult.provider ?? selectedProvider}/{testResult.model ?? selectedModel}).
            {:else}
              Connection failed: {testResult.error ?? "Unknown error."}
            {/if}
          </p>
        {/if}
      </form>
    </div>

    <div class="settings-card">
      <div class="card-head-row">
        <h3 class="card-heading">Setup catalog ({filteredModels.length})</h3>
        <label class="inline-check" for="ai-free-only">
          <input id="ai-free-only" type="checkbox" bind:checked={freeOnly} />
          <span>Free models only</span>
        </label>
      </div>

      <div class="field">
        <label class="sr-only" for="ai-model-search">Search models</label>
        <input
          id="ai-model-search"
          type="search"
          bind:value={modelFilter}
          placeholder="Filter models for {selectedProvider}..."
        />
      </div>

      {#if modelsLoading}
        <p class="status-msg">Loading catalog for {selectedProvider}...</p>
      {:else if catalogFailed}
        <p class="status-msg" role="alert">Could not read this model list. Check the provider connection.</p>
        <button type="button" onclick={() => void loadCatalogFor(selectedProvider, freeOnly)}>Retry catalog</button>
      {:else if filteredModels.length === 0}
        <p class="status-msg">{modelFilter || freeOnly ? "No matching models. Clear the search or free filter."
          : canToggle ? "No available models were returned. Check this account or reconnect."
          : "Connect a provider to see its available models."}</p>
      {:else}
        <p class="field-hint">Setup suggestions only. Choosing a default does not enable it in Alfa.</p>
        <div class="catalog-list" role="list" aria-label="Available models">
          {#each filteredModels.slice(0, catalogLimit) as m (m.ref)}
            <div class="model-visibility" role="listitem">
            <button
              type="button"
              class="catalog-item"
              disabled={saving || !!changingRef}
              class:active={selectedModel === m.id}
              aria-pressed={selectedModel === m.id}
              onclick={() => { selectedModel = m.id; }}
            >
              <span class="catalog-main">
                <strong>{m.name}</strong>
                <code>{m.id}</code>
              </span>
              <span class="badge-row">
                {#if m.free}<span class="pill" data-tone="ok">Free</span>{/if}
                {#if m.agentReady}<span class="pill">Tools</span>{/if}
                {#if m.reasoning}<span class="pill">Reasoning</span>{/if}
                {#if m.vision}<span class="pill">Vision</span>{/if}
              </span>
            </button>
            </div>
          {/each}
        </div>
        {#if filteredModels.length > catalogLimit}
          <button type="button" onclick={() => catalogLimit += 40}>Show more models</button>
        {/if}
      {/if}
    </div>

    <div class="settings-card">
      <h3 class="card-heading">Provider accounts ({cfg?.providers.length ?? 0})</h3>
      {#if !cfg || cfg.providers.length === 0}
        <p class="status-msg">No providers configured yet.</p>
      {:else}
        <ul class="item-list">
          {#each cfg.providers as prov (prov.id)}
            <li class="item-row">
              <div class="item-copy">
                <strong>{prov.id}</strong>
                <span class="meta-line">{cfg.offlineDemo && prov.id === "demo" ? "Offline sample"
                  : prov.hasKey ? "Configured" : "Needs connection"}</span>
                <span class="meta-line">
                  {prov.kind}{prov.protocol ? ` / ${prov.protocol}` : ""}{prov.masked ? ` / ${prov.masked}` : ""}
                </span>
                {#if prov.baseUrl}
                  <span class="meta-line">{prov.baseUrl}</span>
                {/if}
              </div>
              <div class="item-actions">
                {#if prov.kind === "custom"}
                  <button type="button" disabled={discovering || !!changingRef} onclick={() => void handleDiscoverSaved(prov.id)}>
                    Discover
                  </button>
                {/if}
                {#if confirmDisconnectId === prov.id}
                  <button type="button" class="danger" disabled={saving || !!changingRef} onclick={() => void handleDisconnectProvider(prov.id)}>
                    Confirm disconnect
                  </button>
                  <button type="button" disabled={saving || !!changingRef} onclick={() => { confirmDisconnectId = null; }}>
                    Cancel
                  </button>
                {:else}
                  <button type="button" disabled={saving || !!changingRef} onclick={() => { confirmDisconnectId = prov.id; }}>
                    Disconnect
                  </button>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <div class="settings-card">
      <h3 class="card-heading">Add Custom Endpoint &amp; Discover Models</h3>
      <form class="form-stack" onsubmit={(e) => void handleSaveCustom(e)} novalidate>
        <div class="field-grid">
          <div class="field">
            <label for="custom-prov-name">Provider name</label>
            <input id="custom-prov-name" type="text" bind:value={customName} disabled={saving || !!changingRef} placeholder="e.g. ollama-lan" />
          </div>
          <div class="field">
            <label for="custom-prov-proto">Protocol</label>
            <select id="custom-prov-proto" bind:value={customProtocol} disabled={saving || !!changingRef}>
              <option value="openai">OpenAI-compatible</option>
              <option value="anthropic">Anthropic-compatible</option>
            </select>
          </div>
        </div>
        <div class="field-grid">
          <div class="field">
            <label for="custom-prov-url">Base URL</label>
            <input id="custom-prov-url" type="url" bind:value={customBaseUrl} disabled={saving || !!changingRef} placeholder="https://api.example.com/v1" />
          </div>
          <div class="field">
            <label for="custom-prov-key">API key</label>
            <input
              id="custom-prov-key"
              type="password"
              autocomplete="new-password"
              spellcheck={false}
              bind:value={customApiKey}
              disabled={saving || !!changingRef}
              placeholder="Paste endpoint key"
            />
          </div>
        </div>
        <div class="field">
          <label for="custom-prov-models">Model IDs (comma or newline separated)</label>
          <input
            id="custom-prov-models"
            type="text"
            bind:value={customModelsText}
            disabled={saving || !!changingRef}
            placeholder="Use Discover or enter model IDs"
          />
        </div>
        {#if discoverNotice}<p class="feedback ok" role="status">{discoverNotice}</p>{/if}
        {#if discoverError}<p class="feedback error" role="alert">{discoverError}</p>{/if}
        <div class="action-row">
          <button type="button" disabled={discovering || saving || !!changingRef} onclick={() => void handleDiscoverCustom()}>
            {discovering ? "Discovering..." : "Discover models"}
          </button>
          <button type="submit" class="primary" disabled={saving || !!changingRef}>
            {saving ? "Saving..." : "Save custom provider"}
          </button>
        </div>
      </form>
    </div>

    <div class="settings-card">
      <h3 class="card-heading">Assistant Output Style</h3>
      <div class="field">
        <label for="ai-token-saver">Token saver style</label>
        <select
          id="ai-token-saver"
          value={tokenSaver}
          disabled={saving || !!changingRef}
          onchange={(e) => void handleTokenSaverChange(e)}
        >
          <option value="off">Normal</option>
          <option value="caveman">Caveman (terse)</option>
          <option value="ponytail">Ponytail (concise senior dev)</option>
        </select>
      </div>
    </div>

    <OAuthConnectCard
      {role}
      connected={(cfg?.providers ?? []).some((p) => p.kind === "oauth")}
      onConnected={() => void loadAll()}
    />
  {/if}
</div>
