<script lang="ts">
  import { untrack } from "svelte";
  import { ApiError, canonicalProviderId, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { IntegrationCatalogProvider } from "./integrations-workspace-api.ts";
  import { categoryLabel, categoryOf, connectionReady } from "./integrations-catalog.ts";
  import {
    createIntegrationConnection,
    openIntegrationSetup,
    type IntegrationSetupGrant,
  } from "./integrations-setup-api.ts";
  import { credentialPointer, providerMcpShowcaseRows, setupPointer } from "./integrations-mcp.ts";
  import StoredCredentialField from "./StoredCredentialField.svelte";
  import IntegrationSetupForm from "./IntegrationSetupForm.svelte";
  import ProviderLogo from "./ProviderLogo.svelte";
  import ConnectionActions from "./ConnectionActions.svelte";
  import McpSignInPanel from "./McpSignInPanel.svelte";
  import GoogleConnectionPanel from "./GoogleConnectionPanel.svelte";
  import { isGoogleDataProvider } from "./integrations-google-schema.ts";

  let {
    provider,
    connections,
    users,
    owner = null,
    canBack = false,
    canForward = false,
    onBack,
    onForward,
    onClose,
    onChanged,
    googleApps = [],
    focusConnection = null,
    onOpenProvider,
  }: {
    provider: IntegrationCatalogProvider;
    connections: IntegrationConnectionSummary[];
    users: string[];
    owner?: string | null;
    canBack?: boolean;
    canForward?: boolean;
    onBack?: () => void;
    onForward?: () => void;
    onClose: () => void;
    onChanged: (message: string, owner?: string) => void;
    /** The owner's Google OAuth app connections, for native Google providers. */
    googleApps?: IntegrationConnectionSummary[];
    /** A connection named by an address (`?connection=`): scrolled to and focused once. */
    focusConnection?: string | null;
    onOpenProvider?: (id: string) => void;
  } = $props();

  let addressNote = $state("");
  let listEl = $state<HTMLUListElement | null>(null);
  let addressed = false;

  // Runs once per address: a later refresh must not keep pulling the pane back.
  $effect(() => {
    const target = focusConnection;
    const rows = connections;
    if (!target || addressed || !listEl && rows.length > 0) return;
    addressed = true;
    const card = listEl?.querySelector<HTMLElement>(`[data-connection-id="${CSS.escape(target)}"]`);
    if (!card) {
      addressNote = "That connection address no longer matches a connection for this owner.";
      return;
    }
    card.dataset.addressed = "true";
    card.scrollIntoView?.({ block: "center" });
    const heading = card.querySelector<HTMLElement>("strong");
    heading?.setAttribute("tabindex", "-1");
    heading?.focus({ preventScroll: true });
  });

  let methodId = $state(untrack(() => provider.sources[0]?.methods[0]?.id ?? "direct"));
  // Default to the owner the console is showing: users[0] is the default owner,
  // which is the wrong target when the operator is viewing a different account.
  let profile = $state(untrack(() => (owner && (users.length === 0 || users.includes(owner)) ? owner : users[0]) ?? "default"));
  let connectionId = $state("");
  let label = $state("");
  let grant = $state<IntegrationSetupGrant | null>(null);
  let busy = $state(false);
  let error = $state("");
  let copied = $state("");
  let formCard = $state<HTMLDivElement | null>(null);
  let connectionInput = $state<HTMLInputElement | null>(null);

  // Not reactive on purpose: they are only read from request paths and effect cleanup.
  // `activeController` bounds reads and setup grants, which are worthless once the
  // pane is gone. `writeController` bounds the create POST, which is not: the server
  // may already have accepted it, so it has to finish and report where it landed.
  let activeController: AbortController | undefined;
  let writeController: AbortController | undefined;
  let destroyed = false;

  let methods = $derived(provider.sources.flatMap((source) => source.methods.map((method) => ({ ...method, source: source.id }))));
  let selected = $derived(methods.find((method) => method.id === methodId) ?? methods[0] ?? null);
  let canAddSource = $derived(methods.some((method) => method.source === "direct"));
  let showcaseRows = $derived(providerMcpShowcaseRows(provider.id, owner, connections));
  let hasAttention = $derived(connections.some(row => !connectionReady(row)));
  let statusTone = $derived<"ok" | "warn" | "neutral">(connections.length === 0 ? "neutral" : hasAttention ? "warn" : "ok");
  let statusLabel = $derived(
    connections.length === 0 ? "Not connected" : hasAttention ? "Needs attention" : `${connections.length} connected`,
  );
  let guidance = $derived(selected?.guidance ?? methods.find((method) => method.guidance)?.guidance ?? null);
  let uniqueScopes = $derived([...new Set(methods.map((method) => method.scope).filter(Boolean))]);

  // Switching provider or owner makes the draft meaningless, and closing the pane
  // must abort the reads and setup grants that only exist to feed it. The create
  // POST is the exception, because it is a durable write that still reports home.
  $effect(() => {
    const nextProviderId = provider.id;
    const nextOwner = owner;
    void nextProviderId;
    destroyed = false;
    methodId = untrack(() => provider.sources[0]?.methods[0]?.id ?? "direct");
    profile = untrack(
      () => (nextOwner && (users.length === 0 || users.includes(nextOwner)) ? nextOwner : users[0]) ?? "default",
    );
    connectionId = "";
    label = "";
    error = "";
    grant = null;
    return () => {
      destroyed = true;
      activeController?.abort();
      activeController = undefined;
    };
  });

  /** Reads and setup grants: aborted as soon as they stop being useful. */
  function track(): AbortController {
    activeController?.abort();
    activeController = new AbortController();
    return activeController;
  }

  /** A create is durable, so it survives the pane closing and still reports its result. */
  function writeSignal(): AbortSignal {
    writeController?.abort();
    writeController = new AbortController();
    return writeController.signal;
  }

  function focusAddForm() {
    formCard?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    connectionInput?.focus();
  }

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = key;
    } catch {
      copied = `${key}:select`;
    }
    window.setTimeout(() => {
      if (copied === key || copied === `${key}:select`) copied = "";
    }, 2000);
  }

  async function createAndConfigure() {
    if (busy || !selected) return;
    error = "";
    busy = true;
    // Capture everything this submission needs. The detail can be torn down while
    // the request is in flight (an owner switch closes it), and reading reactive
    // props after teardown yields the wrong owner or nothing at all.
    const submittedOwner = profile;
    const method = selected.id;
    const connection = connectionId.trim();
    const providerId = provider.id;
    const providerTitle = provider.title;
    try {
      await createIntegrationConnection(
        {
          user: submittedOwner, provider: providerId,
          connection, label: label.trim() || connection,
          authMethod: method, makeDefault: connections.length === 0,
        },
        writeSignal(),
      );
      // The pane closing mid-flight must not mint a setup form nobody can see, but
      // the create itself still reports so the console can name where it landed.
      try {
        if (!destroyed) await beginSetup(connection, method, submittedOwner, providerId);
      } catch (cause) {
        // The connection exists now, so it is still reported; only its setup has to be retried.
        const reason = cause instanceof ApiError ? cause.message : "Could not open the secure setup session.";
        error = `Connection ${connection} was created, but its setup did not open. ${reason}`;
      }
      onChanged(`Connection ${connection} created for ${providerTitle}.`, submittedOwner);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "Could not create the connection.";
    } finally {
      busy = false;
    }
  }

  async function beginSetup(connection: string, method: string, owner: string, providerId: string) {
    // The setup grant targets the owner selected for this operation, never one
    // re-derived from a refreshed connection list.
    const controller = track();
    const next = await openIntegrationSetup({ provider: providerId, method, user: owner, connection }, controller.signal);
    if (!controller.signal.aborted) grant = next;
  }

  async function rotate(row: IntegrationConnectionSummary) {
    if (busy) return;
    error = "";
    busy = true;
    try {
      // An edit targets the row's own owner: it is the account that saved this
      // credential, regardless of which owner the console is showing.
      await beginSetup(row.id, row.authMethod, row.user, provider.id);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "Could not open the secure setup session.";
    } finally {
      busy = false;
    }
  }

  function tone(row: IntegrationConnectionSummary): "ok" | "warn" | "danger" | "neutral" {
    if (connectionReady(row)) return "ok";
    const state = row.state;
    if (state === "incomplete" || state === "configured" || state === "authorization-required") return "warn";
    if (state === "invalid" || state === "unavailable") return "danger";
    return "neutral";
  }
</script>

<section class="int-detail" aria-labelledby="provider-detail-title">
  <nav class="int-breadcrumb" aria-label="Breadcrumb">
    <div class="int-hist-btns">
      <button
        type="button"
        class="int-hist-btn"
        aria-label="Back"
        disabled={!canBack && !onClose}
        onclick={() => (onBack ? onBack() : onClose())}
      >&#8592;</button>
      <button
        type="button"
        class="int-hist-btn"
        aria-label="Forward"
        disabled={!canForward || !onForward}
        onclick={() => onForward?.()}
      >&#8594;</button>
    </div>
    <button type="button" class="int-crumb-link" onclick={onClose}>Connections</button>
    <span class="int-crumb-sep" aria-hidden="true">&#8250;</span>
    <span class="int-crumb-curr">{provider.title}</span>
  </nav>

  <header class="int-detail-hero">
    <div class="int-detail-hero-id">
      <ProviderLogo providerId={provider.id} label={provider.title} size="lg" />
      <div class="int-detail-hero-meta">
        <div class="int-detail-title-row">
          <h3 id="provider-detail-title">{provider.title}</h3>
          <span class="int-detail-status" data-tone={statusTone}>&#8226; {statusLabel}</span>
        </div>
        <p class="int-detail-sub">{provider.description}</p>
      </div>
    </div>
    <div class="int-detail-actions">
      {#if showcaseRows[0]}
        <button type="button" class="int-btn-secondary" onclick={() => void copy(showcaseRows[0].call, "hero:mcp")}>
          {copied === "hero:mcp" ? "Copied MCP" : "Copy MCP route"}
        </button>
      {/if}
      {#if canAddSource && !grant}
        <button type="button" class="int-btn-primary" onclick={focusAddForm}>
          {connections.length > 0 ? "+ Add connection" : "Connect"}
        </button>
      {/if}
    </div>
  </header>

  <div class="int-detail-section">
    <h4 class="int-detail-section-title">Connection</h4>
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
    {#if addressNote}<p class="feedback pending" role="status">{addressNote}</p>{/if}

    {#if grant}
      {#key grant}
        <IntegrationSetupForm
          {grant}
          onCancel={() => { grant = null; }}
          onReopen={async () => {
            if (!grant) return;
            const { connection, methodId, user, provider } = grant.schema;
            await beginSetup(connection, methodId, user, provider);
          }}
          onSaved={(message) => {
            const savedOwner = grant?.schema.user ?? profile;
            grant = null;
            onChanged(message, savedOwner);
          }}
        />
      {/key}
    {:else}
      {#if connections.length === 0}
        <p class="int-hint">No connections yet. Create a named connection, then save its credential.</p>
      {:else}
        <ul class="int-conn-list" bind:this={listEl}>
          {#each connections as row (`${row.user}:${row.id}`)}
            {@const read = credentialPointer(row)}
            {@const setup = setupPointer(row)}
            <li class="int-conn-card" data-connection-id={row.id}>
              <div class="int-conn-info">
                <div class="int-conn-heading">
                  <strong>{row.label}</strong>
                  <code>{canonicalProviderId(row.provider)}/{row.id}</code>
                  <span class="int-pill" data-tone={tone(row)}>{row.state}</span>
                  {#if row.isDefault}<span class="int-pill" data-tone="ok">default</span>{/if}
                </div>
                <p class="int-conn-meta">{row.user} · {row.source} · {row.authMethod}</p>
                {#if row.missing.length > 0}
                  <p class="int-conn-warn">Missing: {row.missing.join(", ")}</p>
                {/if}

                {#if row.user === owner && row.source === "direct"}
                  {#each row.storedSecretFields ?? [] as field (field)}
                    <StoredCredentialField {row} {field} />
                  {/each}
                {/if}

                <details class="int-detail-mcp">
                  <summary>MCP credential route</summary>
                  <div class="int-mcp-line">
                    <span class="int-mcp-label">Read</span>
                    <code class="int-mcp-call">{read.call}</code>
                    <button type="button" onclick={() => void copy(read.call, `${row.user}:${row.id}:read`)}>
                      {copied === `${row.user}:${row.id}:read` ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p class="int-mcp-note">{read.note}</p>
                  <div class="int-mcp-line">
                    <span class="int-mcp-label">Setup</span>
                    <code class="int-mcp-call">{setup.call}</code>
                    <button type="button" onclick={() => void copy(setup.call, `${row.user}:${row.id}:setup`)}>
                      {copied === `${row.user}:${row.id}:setup` ? "Copied" : "Copy"}
                    </button>
                  </div>
                  <p class="int-mcp-note">{setup.note}</p>
                </details>
              </div>
              {#if row.sharedFrom}
                <p class="int-hint">Shared by {row.sharedFrom.user}. Its credential is changed there.</p>
              {:else if isGoogleDataProvider(row.provider)}
                <GoogleConnectionPanel {row} catalog={provider.google} apps={googleApps} {onChanged} {onOpenProvider} />
              {:else if row.source === "direct"}
                {#if row.mcpSignIn}<McpSignInPanel {row} {onChanged} />{/if}
                <button
                  type="button"
                  class="int-btn-secondary"
                  disabled={busy}
                  onclick={() => void rotate(row)}
                >{row.missing.length ? "Finish setup" : row.authMethod === "oauth2" || row.authMethod === "none" ? "Edit settings" : "Rotate credential"}</button>
              {:else}
                <p class="int-hint">Authorize this connection in its provider. MSO never stores those tokens.</p>
              {/if}
              <ConnectionActions {row} {users} {onChanged} />
            </li>
          {/each}
        </ul>
      {/if}

      {#if canAddSource}
        <div class="int-detail-form-card" bind:this={formCard}>
          <h5 class="int-detail-section-title">Add a connection</h5>
          <div class="int-detail-form">
            <div class="field">
              <label for="detail-method">Credential method</label>
              <select id="detail-method" bind:value={methodId} onchange={() => { connectionId = ""; label = ""; }}>
                {#each methods as method (method.id)}
                  <option value={method.id}>{method.label}</option>
                {/each}
              </select>
            </div>
            <div class="field">
              <label for="detail-profile">Credential profile</label>
              <select id="detail-profile" bind:value={profile}>
                {#each (users.length ? users : ["default"]) as user (user)}<option value={user}>{user}</option>{/each}
              </select>
            </div>
            <div class="field">
              <label for="detail-connection">Connection id</label>
              <input
                id="detail-connection"
                bind:this={connectionInput}
                bind:value={connectionId}
                placeholder="production"
                autocomplete="off"
              />
            </div>
            <div class="field">
              <label for="detail-label">Label</label>
              <input
                id="detail-label"
                bind:value={label}
                placeholder={selected?.label ?? provider.title}
                autocomplete="off"
              />
            </div>
            <div class="int-detail-form-foot">
              {#if selected}
                <p class="int-hint">
                  {selected.id === "oauth2" ? "You sign in after this step. MSO stores the tokens owner-only." : selected.id === "none" ? "This server needs no credential." : `${selected.fields.length} credential field(s), stored owner-only under ${selected.source}.`}
                </p>
              {/if}
              <button
                type="button"
                class="int-btn-primary"
                disabled={busy || !connectionId.trim()}
                onclick={() => void createAndConfigure()}
              >{busy ? "Working..." : "Create and configure"}</button>
            </div>
          </div>
        </div>
      {:else}
        <p class="int-hint">
          This provider is authorized through {provider.sources.map((source) => source.label).join(" or ")}.
          MSO stores the routing identifiers, never the provider tokens.
        </p>
      {/if}
    {/if}
  </div>

  <div class="int-detail-section">
    <h4 class="int-detail-section-title">Information</h4>
    <div class="int-info-card">
      <p class="int-info-desc">{provider.description}</p>
      {#if provider.id === "convex"}
        <p class="int-info-note">
          One Convex provider covers both deployment kinds. Cloud connections use a team token or deployment
          key, self-hosted connections use a deployment URL and admin key. There is no separate cloud card.
        </p>
      {/if}
      {#if guidance && guidance.steps.length > 0}
        <ol class="int-info-steps">
          {#each guidance.steps as step (step)}<li>{step}</li>{/each}
        </ol>
      {/if}
      <dl class="int-info-dl">
        <dt>Provider ID</dt>
        <dd><code>{canonicalProviderId(provider.id)}</code></dd>
        <dt>Category</dt>
        <dd>{categoryLabel(categoryOf(provider.id))}</dd>
        <dt>Sources</dt>
        <dd>{provider.sources.map((source) => source.label).join(", ")}</dd>
        <dt>Auth methods</dt>
        <dd>{methods.map((method) => method.label).join(", ")}</dd>
        {#if uniqueScopes.length > 0}
          <dt>Scopes</dt>
          <dd>{uniqueScopes.join(", ")}</dd>
        {/if}
        <dt>Active workspace</dt>
        <dd>{owner ?? profile}</dd>
        {#if guidance?.url}
          <dt>{guidance.reference === guidance.url ? "Documentation" : "Provider console"}</dt>
          <dd>
            <a href={guidance.url} target="_blank" rel="noopener noreferrer">{guidance.url}</a>
          </dd>
        {/if}
        {#if guidance?.reference && guidance.reference !== guidance.url}
          <dt>Documentation</dt>
          <dd>
            <a href={guidance.reference} target="_blank" rel="noopener noreferrer">{guidance.reference}</a>
          </dd>
        {/if}
      </dl>
    </div>
  </div>
  <details class="int-commands">
    <summary>MCP quick commands</summary>
    <div class="int-mcp-showcase" aria-label="MCP quick commands">
      <div class="int-mcp-showcase-list">
        {#each showcaseRows as row (row.key)}
          <button type="button" class="int-mcp-row" onclick={() => void copy(row.call, row.key)}>
            <span class="int-mcp-row-badge">
              <ProviderLogo providerId={provider.id} label={provider.title} size="sm" />
              <span>{row.badge}</span>
            </span>
            <span class="int-mcp-row-text">
              <span class="int-mcp-row-summary">{row.summary}</span>
              <code class="int-mcp-row-call">{row.call}</code>
            </span>
            <span class="int-mcp-row-arrow" aria-hidden="true">
              {copied === row.key ? "Copied" : "\u2192"}
            </span>
          </button>
        {/each}
      </div>
    </div>
  </details>
</section>
