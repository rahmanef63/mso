<script lang="ts">
  import { ApiError, type IntegrationConnectionSummary } from "./integrations-api.ts";
  import type { ConnectionRef } from "./integrations-manage-api.ts";
  import { signOutMcp, startMcpSignIn, verifyConnection } from "./integrations-mcp-sign-in-api.ts";

  // OAuth sign-in for one MCP connection. The sign-in happens on the server's own page in a
  // new tab, and the owner sees that page's host before opening it.
  let { row, onChanged }: { row: IntegrationConnectionSummary; onChanged: (message: string, owner?: string) => void } = $props();

  let busy = $state(false);
  let error = $state("");
  let note = $state("");
  let link = $state<{ href: string; host: string } | null>(null);
  let confirmSignOut = $state(false);
  let ref = $derived<ConnectionRef>({ user: row.user, provider: row.provider, connection: row.id });
  let info = $derived(row.mcpSignIn);
  let ready = $derived(row.missing.length === 0);

  async function run(task: () => Promise<string>, refresh = true) {
    if (busy) return;
    busy = true;
    error = "";
    note = "";
    try {
      note = await task();
      if (refresh) onChanged(note, row.user);
    } catch (cause) {
      error = cause instanceof ApiError ? cause.message : "The request failed. Retry in a moment.";
    } finally {
      busy = false;
    }
  }

  function signIn() {
    link = null;
    void run(async () => {
      link = await startMcpSignIn(ref);
      return "Sign-in link ready. The connection works after you approve access there.";
    }, false);
  }

  function signOut() {
    if (!confirmSignOut) {
      confirmSignOut = true;
      return;
    }
    confirmSignOut = false;
    link = null;
    void run(async () => {
      await signOutMcp(ref);
      return "Signed out. MSO deleted its tokens. You can also remove MSO in that service's own account settings.";
    });
  }

  function verify() {
    void run(async () => {
      const check = await verifyConnection(ref);
      return `${check.ok === true ? "Verified" : "Not verified"}: ${check.detail}`;
    });
  }
</script>

<section class="mcp-panel" aria-label={`MCP sign-in for ${row.label}`}>
  {#if info?.signedIn}
    <p>Signed in{info.issuer ? ` through ${info.issuer.replace(/^https:\/\//, "")}` : ""}.</p>
    {#if info.permissions.length > 0}<p class="int-hint">Permissions: {info.permissions.join(", ")}</p>{/if}
  {:else if ready}
    <p class="int-hint">You are not signed in. MSO opens the server's own sign-in page and never sees your password.</p>
  {:else}
    <p class="int-hint">Finish setup first, then sign in.</p>
  {/if}

  <div class="mcp-actions">
    <button type="button" class={info?.signedIn ? "int-btn-secondary" : "int-btn-primary"} disabled={busy || !ready} onclick={signIn}>
      {info?.signedIn ? "Sign in again" : "Sign in"}
    </button>
    {#if info?.signedIn}
      <button type="button" class="int-btn-secondary" disabled={busy} onclick={verify}>Verify connection</button>
      <button type="button" class="int-btn-secondary" data-tone="danger" disabled={busy} onclick={signOut}>
        {confirmSignOut ? "Confirm sign out" : "Sign out"}
      </button>
      {#if confirmSignOut}
        <button type="button" class="int-btn-secondary" onclick={() => { confirmSignOut = false; }}>Cancel</button>
      {/if}
    {/if}
  </div>

  {#if link}
    <p><a href={link.href} target="_blank" rel="noopener noreferrer">Continue to {link.host}</a> The link works for ten minutes.</p>
  {/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if note}<p class="feedback ok" role="status">{note}</p>{/if}
</section>

<style>
  .mcp-panel { display: grid; flex: 1 1 100%; gap: 0.5rem; margin-block: 0.5rem; }
  .mcp-panel p { margin: 0; font-size: 0.875rem; overflow-wrap: anywhere; }
  .mcp-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
