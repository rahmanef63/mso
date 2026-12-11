<script lang="ts">
  import { untrack } from "svelte";
  import { ApiError, canonicalProviderId, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { IntegrationCatalogProvider } from "./integrations-workspace-api.ts";
  import {
    createIntegrationConnection, openIntegrationSetup,
    type IntegrationSetupGrant,
  } from "./integrations-setup-api.ts";
  import { credentialPointer, setupPointer } from "./integrations-mcp.ts";
  import IntegrationSetupForm from "./IntegrationSetupForm.svelte";
  import ProviderLogo from "./ProviderLogo.svelte";

  let {
    provider,
    connections,
    users,
    owner,
    onClose,
    onChanged,
  }: {
    provider: IntegrationCatalogProvider;
    connections: IntegrationConnectionSummary[];
    users: string[];
    /** Credential owner currently being viewed; the create form must target it. */
    owner?: string | null;
    onClose: () => void;
    onChanged: (message: string, owner?: string) => void;
  } = $props();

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

  let methods = $derived(provider.sources.flatMap((source) => source.methods.map((method) => ({ ...method, source: source.id }))));
  let selected = $derived(methods.find((method) => method.id === methodId) ?? methods[0] ?? null);
  let canAddSource = $derived(methods.some((method) => method.source === "direct"));

  function resetDraft() {
    connectionId = "";
    label = "";
    error = "";
    grant = null;
  }

  $effect(() => () => resetDraft());

  async function copy(text: string, key: string) {
    try {
      await navigator.clipboard.writeText(text);
      copied = key;
    } catch {
      copied = `${key}:select`;
    }
  }

  async function createAndConfigure() {
    if (busy || !selected) return;
    error = "";
    busy = true;
    // Capture everything this submission needs. The detail can be torn down while
    // the request is in flight (an owner switch closes it), and reading reactive
    // props after teardown yields null instead of the submitted shape.
    const owner = profile;
    const method = selected.id;
    const connection = connectionId.trim();
    const providerId = provider.id;
    const providerTitle = provider.title;
    try {
      await createIntegrationConnection({
        user: owner, provider: providerId,
        connection, label: label.trim() || connection,
        authMethod: method, makeDefault: connections.length === 0,
      }, new AbortController().signal);
      await beginSetup(connection, method, owner, providerId);
      onChanged(`Connection ${connection} created for ${providerTitle}.`, owner);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "Could not create the connection.";
    } finally {
      busy = false;
    }
  }

  async function beginSetup(connection: string, method: string, owner: string, providerId: string) {
    // The setup grant targets the owner that was selected for this operation, never
    // one re-derived from a refreshed connection list.
    grant = await openIntegrationSetup(
      { provider: providerId, method, user: owner, connection }, new AbortController().signal,
    );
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

  function tone(state: string): "ok" | "warn" | "danger" | "neutral" {
    if (state === "verified" || state === "ACTIVE") return "ok";
    if (state === "incomplete" || state === "configured" || state === "authorization-required") return "warn";
    if (state === "invalid" || state === "unavailable") return "danger";
    return "neutral";
  }
</script>

<section class="detail" aria-labelledby="provider-detail-title">
  <header class="feature-header detail-header">
    <div class="detail-title">
      <ProviderLogo providerId={provider.id} label={provider.title} size="lg" />
      <div class="detail-title-text">
        <h3 id="provider-detail-title">{provider.title}</h3>
        <code class="detail-title-code">{canonicalProviderId(provider.id)}</code>
      </div>
    </div>
    <button type="button" onclick={onClose}>Close</button>
  </header>
  <p class="detail-desc">{provider.description}</p>

  {#if provider.id === "convex"}
    <p class="detail-note">
      One Convex provider covers both deployment kinds. Cloud connections use a team token or deployment
      key, self-hosted connections use a deployment URL and admin key. There is no separate cloud card.
    </p>
  {/if}

  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}

  {#if grant}
    <IntegrationSetupForm
      {grant}
      onCancel={() => { grant = null; }}
      onSaved={(message) => { const owner = grant?.schema.user ?? profile; grant = null; onChanged(message, owner); }}
    />
  {:else}
    <h4 class="detail-sub">Existing connections</h4>
    {#if connections.length === 0}
      <p class="detail-empty">No connections yet. Create a named connection, then save its credential.</p>
    {:else}
      <ul class="detail-list">
        {#each connections as row (`${row.user}:${row.id}`)}
          {@const read = credentialPointer(row)}
          {@const setup = setupPointer(row)}
          <li class="detail-row">
            <div class="detail-info">
              <div class="detail-heading">
                <strong>{row.label}</strong>
                <code>{canonicalProviderId(row.provider)}/{row.id}</code>
                <span class="pill" data-tone={tone(row.state)}>{row.state}</span>
                {#if row.isDefault}<span class="pill" data-tone="ok">default</span>{/if}
              </div>
              <p class="detail-meta">{row.user} · {row.source} · {row.authMethod}</p>
              {#if row.missing.length > 0}<p class="detail-warn">Missing: {row.missing.join(", ")}</p>{/if}

              <details class="detail-mcp">
                <summary>MCP credential route</summary>
                <div class="mcp-line">
                  <span class="mcp-label">Read</span>
                  <code class="mcp-call">{read.call}</code>
                  <button type="button" onclick={() => void copy(read.call, `${row.user}:${row.id}:read`)}>
                    {copied === `${row.user}:${row.id}:read` ? "Copied" : "Copy"}
                  </button>
                </div>
                <p class="mcp-note">{read.note}</p>
                <div class="mcp-line">
                  <span class="mcp-label">Setup</span>
                  <code class="mcp-call">{setup.call}</code>
                  <button type="button" onclick={() => void copy(setup.call, `${row.user}:${row.id}:setup`)}>
                    {copied === `${row.user}:${row.id}:setup` ? "Copied" : "Copy"}
                  </button>
                </div>
                <p class="mcp-note">{setup.note}</p>
              </details>
            </div>
            {#if row.source === "direct"}
              <button type="button" disabled={busy} onclick={() => void rotate(row)}>
                {row.missing.length ? "Finish setup" : "Rotate credential"}
              </button>
            {:else}
              <p class="detail-meta">Authorize this connection in its provider. MSO never stores those tokens.</p>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}

    {#if canAddSource}
      <h4 class="detail-sub">Add a connection</h4>
      <div class="detail-form">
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
          <input id="detail-connection" bind:value={connectionId} placeholder="production" autocomplete="off" />
        </div>
        <div class="field">
          <label for="detail-label">Label</label>
          <input id="detail-label" bind:value={label} placeholder={selected?.label ?? provider.title} autocomplete="off" />
        </div>
        <div class="actions">
          <button type="button" class="primary" disabled={busy || !connectionId.trim()} onclick={() => void createAndConfigure()}>
            {busy ? "Working..." : "Create and configure"}
          </button>
        </div>
        {#if selected}
          <p class="detail-note">{selected.fields.length} credential field(s), stored owner-only under {selected.source}.</p>
        {/if}
      </div>
    {:else}
      <p class="detail-note">
        This provider is authorized through {provider.sources.map((source) => source.label).join(" or ")}.
        MSO stores the routing identifiers, never the provider tokens.
      </p>
    {/if}
  {/if}
</section>

<style>
  .detail { border: 0; border-top: 0.5px solid var(--sep); border-radius: 0; box-shadow: none; padding: 0.75rem 0 0; background: transparent; display: grid; gap: 0.5rem; }
  .detail-header { align-items: flex-start; }
  .detail-title { display: flex; align-items: center; gap: 0.625rem; min-width: 0; }
  .detail-title-text { display: grid; gap: 0.0625rem; min-width: 0; }
  .detail-title-text h3 { margin: 0; }
  .detail-title-code { font-size: 0.6875rem; color: var(--muted); }
  .detail-desc { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .detail-note { margin: 0; font-size: 0.75rem; color: var(--muted); }
  .detail-sub { margin: 0.5rem 0 0; font-size: 0.875rem; font-weight: 600; text-transform: none; letter-spacing: 0; color: var(--text); }
  .detail-empty { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .detail-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 0.5rem; }
  .detail-row { display: flex; gap: 0.625rem; align-items: flex-start; justify-content: space-between; flex-wrap: wrap; padding: 0.5rem 0; border: 0; border-bottom: 0.5px solid var(--sep); border-radius: 0; background: transparent; }
  .detail-info { display: grid; gap: 0.2rem; min-width: 0; flex: 1 1 12rem; }
  .detail-heading { display: flex; gap: 0.375rem; flex-wrap: wrap; align-items: center; }
  .detail-heading code { font-size: 0.75rem; color: var(--muted); }
  .detail-meta { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .detail-warn { margin: 0; font-size: 0.75rem; color: var(--warn); }
  .detail-form { display: grid; gap: 0.625rem; min-width: 0; }
  .field input, .field select { width: 100%; min-width: 0; min-height: var(--ui-control-height); }
  .pill { display: inline-block; padding: 0.125rem 0.5rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.7rem; color: var(--muted); }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="warn"] { color: var(--warn); background: var(--warn-bg); border-color: var(--warn); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }

  .detail-mcp { border-top: 1px dashed var(--border); padding-top: 0.375rem; margin-top: 0.125rem; }
  .detail-mcp summary { cursor: pointer; font-size: 0.75rem; color: var(--accent); }
  .mcp-line { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; margin-top: 0.375rem; }
  .mcp-label { font-size: 0.625rem; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); flex: 0 0 auto; }
  .mcp-call {
    flex: 1 1 12rem; min-width: 0; font-size: 0.6875rem; color: var(--fg);
    background: color-mix(in srgb, var(--fg) 6%, transparent); border-radius: 0.25rem;
    padding: 0.1875rem 0.375rem; overflow-wrap: anywhere; user-select: all;
  }
  .mcp-note { margin: 0.1875rem 0 0; font-size: 0.6875rem; color: var(--muted); }
  @media (max-width: 420px) {
    .detail { padding: 0.625rem; }
    .actions button { flex: 1 1 100%; }
    .mcp-line button { flex: 1 1 auto; }
  }
</style>
