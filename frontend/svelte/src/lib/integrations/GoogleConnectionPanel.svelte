<script lang="ts">
  import { ApiError, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { ConnectionRef } from "./integrations-manage-api.ts";
  import { GOOGLE_APP_PROVIDER, type IntegrationGoogleCatalog } from "./integrations-google-schema.ts";
  import { bindGoogleApp, disconnectGoogle, startGoogleAuthorization, verifyGoogle } from "./integrations-google-api.ts";

  // Native Google consent for one Search Console or Analytics connection: choose the
  // owner's Google OAuth app, get a one-time consent link, verify real API access and
  // disconnect. Replaces the compressed lib/infra/google-connection-ui.ts panel.
  let {
    row,
    catalog,
    apps,
    onChanged,
    onOpenProvider,
  }: {
    row: IntegrationConnectionSummary;
    catalog?: IntegrationGoogleCatalog;
    /** The owner's Google OAuth app connections. */
    apps: IntegrationConnectionSummary[];
    onChanged: (message: string, owner?: string) => void;
    onOpenProvider?: (id: string) => void;
  } = $props();

  let choice = $state("");
  let busy = $state(false);
  let error = $state("");
  let note = $state("");
  let consentUrl = $state("");
  let confirmDisconnect = $state(false);

  let ref = $derived<ConnectionRef>({ user: row.user, provider: row.provider, connection: row.id });
  let bound = $derived(row.google?.appConnection ?? null);
  let ownApps = $derived(apps.filter((app) => app.user === row.user && !app.sharedFrom && app.provider === GOOGLE_APP_PROVIDER));
  let selectId = $derived(`google-app-${row.user}-${row.id}`.replace(/[^A-Za-z0-9_-]/g, "_"));

  $effect(() => {
    choice = bound ?? "";
  });

  async function run(task: () => Promise<string | void>, refresh = true) {
    if (busy) return;
    busy = true;
    error = "";
    note = "";
    try {
      const message = await task();
      if (message) note = message;
      if (refresh) onChanged(message || "Google connection updated.", row.user);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "The Google request failed. Retry in a moment.";
    } finally {
      busy = false;
    }
  }

  function bind() {
    void run(async () => {
      await bindGoogleApp(ref, choice);
      return `${row.label} now uses the Google app ${choice}.`;
    });
  }

  function connect() {
    consentUrl = "";
    void run(async () => {
      consentUrl = await startGoogleAuthorization(ref);
      return "Consent link ready. It is not connected until you finish on Google.";
    }, false);
  }

  function verify() {
    void run(async () => {
      const check = await verifyGoogle(ref);
      return `${check.ok === true ? "Verified" : "Status"}: ${check.detail}`;
    });
  }

  function disconnect() {
    if (!confirmDisconnect) {
      confirmDisconnect = true;
      return;
    }
    confirmDisconnect = false;
    consentUrl = "";
    void run(async () => {
      await disconnectGoogle(ref);
      return "Google authorization removed from MSO. The app stays allowed in your Google account until you remove it there.";
    });
  }
</script>

<section class="google-panel" aria-label={`Google access for ${row.label}`}>
  <p class="int-hint">Google consent is separate from the OAuth app setup. This connection only reads data.</p>
  {#if row.google?.accountEmail}<p>Google account: {row.google.accountEmail}</p>{/if}
  {#if row.google?.requiredScope}<p class="int-hint">Required permission: <code>{row.google.requiredScope}</code></p>{/if}
  {#if catalog?.callbackUrl}
    <p class="int-hint">Register this exact redirect in Google Cloud: <code>{catalog.callbackUrl}</code></p>
  {:else}
    <p class="int-hint">An installation owner must set OS_PUBLIC_ORIGIN to the public HTTPS address before Google consent works.</p>
  {/if}

  <div class="field">
    <label for={selectId}>Google OAuth app</label>
    <select id={selectId} bind:value={choice} disabled={busy}>
      <option value="">Choose an app...</option>
      {#each ownApps as app (app.id)}<option value={app.id}>{app.label} · {app.id}</option>{/each}
    </select>
  </div>

  <div class="google-actions">
    <button type="button" class="int-btn-secondary" disabled={busy || !choice || choice === bound} onclick={bind}>Use selected app</button>
    {#if onOpenProvider}
      <button type="button" class="int-btn-secondary" onclick={() => onOpenProvider?.(GOOGLE_APP_PROVIDER)}>
        {ownApps.length ? "Manage Google OAuth apps" : "Set up Google OAuth app"}
      </button>
    {/if}
    <button type="button" class="int-btn-primary" disabled={busy || !bound || !catalog?.callbackUrl} onclick={connect}>
      {row.google?.accountEmail ? "Reconnect with Google" : "Connect with Google"}
    </button>
    <button type="button" class="int-btn-secondary" disabled={busy} onclick={verify}>Verify API access</button>
    <button type="button" class="int-btn-secondary" data-tone="danger" disabled={busy} onclick={disconnect}>
      {confirmDisconnect ? "Confirm disconnect" : "Disconnect from MSO"}
    </button>
    {#if confirmDisconnect}
      <button type="button" class="int-btn-secondary" onclick={() => { confirmDisconnect = false; }}>Cancel</button>
    {/if}
  </div>

  {#if consentUrl}
    <p>
      <a href={consentUrl} target="_blank" rel="noopener noreferrer">Continue to Google</a>
      Finish consent in the new tab, then come back and verify. The link works for ten minutes.
    </p>
  {/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if note}<p class="feedback ok" role="status">{note}</p>{/if}

  {#if catalog && catalog.operations.length > 0}
    <details>
      <summary>Available read-only operations</summary>
      <ul class="google-ops">
        {#each catalog.operations as op (op.name)}<li><code>{op.name}</code> {op.description}</li>{/each}
      </ul>
    </details>
  {/if}
  <p class="int-hint">Google authorizations are not shared or copied to other owners. Each account needs its own consent.</p>
</section>

<style>
  .google-panel { display: grid; gap: 0.5rem; margin-block: 0.5rem; }
  .google-panel p { margin: 0; overflow-wrap: anywhere; }
  .google-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .google-ops { margin: 0.25rem 0 0; padding-inline-start: 1.25rem; font-size: 0.8125rem; }
  code { font: 0.8125rem/1.4 var(--font-mono); overflow-wrap: anywhere; }
</style>
