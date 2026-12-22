<script lang="ts">
  import "./A2ASection.css";
  import {
    ApiError,
    a2aTaskLabel,
    createA2AInboundToken,
    formatTimestamp,
    readA2AState,
    registerA2APeer,
    removeA2AInboundToken,
    removeA2APeer,
    shortA2AId,
    type A2ASettingsState,
  } from "./settings-extra-api.ts";

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let isOwner = $derived(role === "owner");
  let loading = $state(true);
  let loadError = $state<string | null>(null);
  // Plain on purpose: the load effect must not depend on its own result.
  let loaded = false;
  let snapshot = $state<A2ASettingsState | null>(null);
  let busy = $state(false);
  let actionError = $state<string | null>(null);
  let actionNotice = $state<string | null>(null);

  let peerUrl = $state("");
  let peerAlias = $state("");
  let pendingPeerRemove = $state<{ id: string; alias: string } | null>(null);

  let tokenLabel = $state("peer");
  let tokenScope = $state<"read" | "write" | "exec">("read");
  let oneTimeToken = $state("");
  let pendingTokenRemove = $state<{ id: string; label: string } | null>(null);

  let copiedKey = $state<string | null>(null);
  let abortCtrl: AbortController | undefined;

  let peers = $derived(snapshot?.agents ?? []);
  let credentials = $derived(snapshot?.credentials ?? []);
  let inboundTokens = $derived(snapshot?.inboundTokens ?? []);
  let tasks = $derived(snapshot?.tasks ?? []);
  let activity = $derived(snapshot?.activity ?? []);

  function formatError(err: unknown, fallback: string): string {
    return err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback;
  }

  async function refresh() {
    if (!isOwner) return;
    abortCtrl?.abort();
    const ctrl = new AbortController();
    abortCtrl = ctrl;
    // Only the first load replaces the page: a reload keeps the open forms, sign-in flows and
    // the result of the write that caused it.
    const first = !loaded;
    loading = first;
    loadError = null;
    try {
      const next = await readA2AState(ctrl.signal);
      if (ctrl.signal.aborted) return;
      snapshot = next;
      loaded = true;
    } catch (err) {
      if (ctrl.signal.aborted) return;
      const message = formatError(err, "Could not load A2A settings.");
      if (first) loadError = message;
      else actionError = message;
    } finally {
      if (!ctrl.signal.aborted) loading = false;
    }
  }

  $effect(() => {
    if (!isOwner) {
      abortCtrl?.abort();
      return;
    }
    void refresh();
    return () => { abortCtrl?.abort(); };
  });

  async function copyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      copiedKey = key;
      setTimeout(() => { if (copiedKey === key) copiedKey = null; }, 2000);
    } catch {
      actionError = "Clipboard copy failed. Select the text and copy it manually.";
    }
  }

  async function handleRegisterPeer(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwner || busy) return;
    busy = true;
    actionError = null;
    actionNotice = null;
    try {
      await registerA2APeer({ url: peerUrl, ...(peerAlias.trim() ? { alias: peerAlias.trim() } : {}) }, new AbortController().signal);
      actionNotice = "Peer agent registered.";
      peerUrl = "";
      peerAlias = "";
      await refresh();
    } catch (err) {
      actionError = formatError(err, "Could not register peer agent.");
    } finally {
      busy = false;
    }
  }

  async function handleRemovePeer() {
    if (!isOwner || !pendingPeerRemove || busy) return;
    const target = pendingPeerRemove;
    busy = true;
    actionError = null;
    actionNotice = null;
    try {
      await removeA2APeer(target.id, new AbortController().signal);
      pendingPeerRemove = null;
      actionNotice = `Removed peer ${target.alias}.`;
      await refresh();
    } catch (err) {
      actionError = formatError(err, "Could not remove peer agent.");
    } finally {
      busy = false;
    }
  }

  async function handleCreateToken(event: SubmitEvent) {
    event.preventDefault();
    if (!isOwner || busy) return;
    busy = true;
    actionError = null;
    actionNotice = null;
    oneTimeToken = "";
    const label = tokenLabel.trim();
    try {
      const created = await createA2AInboundToken({ label, scope: tokenScope }, new AbortController().signal);
      oneTimeToken = created.token;
      actionNotice = `Inbound credential "${created.profile.label}" created. Copy it now because it will not be shown again.`;
      tokenLabel = "peer";
      await refresh();
    } catch (err) {
      actionError = formatError(err, "Could not create inbound credential.");
    } finally {
      busy = false;
    }
  }

  async function handleRemoveToken() {
    if (!isOwner || !pendingTokenRemove || busy) return;
    const target = pendingTokenRemove;
    busy = true;
    actionError = null;
    actionNotice = null;
    try {
      await removeA2AInboundToken(target.id, new AbortController().signal);
      pendingTokenRemove = null;
      actionNotice = `Revoked inbound credential ${target.label}.`;
      await refresh();
    } catch (err) {
      actionError = formatError(err, "Could not revoke inbound credential.");
    } finally {
      busy = false;
    }
  }
</script>

<div class="a2a-section" data-a2a-settings-state={!isOwner ? "owner-only" : loading ? "loading" : loadError ? "error" : "ready"}>
  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to configure A2A peers, inbound credentials, and the agent card.
    </p>
  {:else if loading}
    <div class="card-head-row">
      <p class="status-msg" role="status">Loading A2A peers, credentials, and activity...</p>
      <button type="button" aria-label="Refresh A2A settings" onclick={() => void refresh()}>Refresh</button>
    </div>
  {:else if loadError}
    <div class="feedback error" role="alert">
      <p>{loadError}</p>
      <button type="button" onclick={() => void refresh()}>Retry</button>
    </div>
  {:else if snapshot}
    {#if actionNotice}<p class="feedback ok" role="status">{actionNotice}</p>{/if}
    {#if actionError}<p class="feedback error" role="alert">{actionError}</p>{/if}

    <div class="settings-card">
      <div class="card-head-row">
        <h3 class="card-heading">Inbound A2A Server</h3>
        <span class="pill" data-tone={snapshot.inbound.enabled ? "ok" : "warn"}>
          {snapshot.inbound.enabled ? "Enabled" : "Disabled"}
        </span>
      </div>
      {#if snapshot.inbound.enabled}
        {#if snapshot.inbound.cardUrl}
          <div class="copy-line">
            <span class="meta-line">Agent card</span>
            <code>{snapshot.inbound.cardUrl}</code>
            <button type="button" aria-label="Copy agent card URL" onclick={() => void copyText("card", snapshot?.inbound.cardUrl ?? "")}>
              {copiedKey === "card" ? "Copied" : "Copy"}
            </button>
          </div>
        {/if}
        {#if snapshot.inbound.protocolUrl}
          <div class="copy-line">
            <span class="meta-line">Protocol endpoint</span>
            <code>{snapshot.inbound.protocolUrl}</code>
            <button type="button" aria-label="Copy protocol endpoint URL" onclick={() => void copyText("protocol", snapshot?.inbound.protocolUrl ?? "")}>
              {copiedKey === "protocol" ? "Copied" : "Copy"}
            </button>
          </div>
        {/if}
      {:else}
        <p class="status-msg">
          Inbound A2A is off. Reason: <code>{snapshot.inbound.reason ?? "disabled"}</code>.
          Set OS_A2A_INBOUND_ENABLED=1 and OS_PUBLIC_ORIGIN to an https origin, then restart MSO.
        </p>
      {/if}
    </div>

    <div class="settings-card">
      <h3 class="card-heading">Peer Agents ({peers.length})</h3>
      {#if peers.length === 0}
        <p class="status-msg">No peer agents registered yet.</p>
      {:else}
        <ul class="item-list" aria-label="Registered A2A peers">
          {#each peers as peer (peer.id)}
            <li class="item-row">
              <div class="item-copy">
                <div class="badge-row">
                  <strong>{peer.alias}</strong>
                  <span class="pill">{peer.cardVersion ? `v${peer.cardVersion}` : "no version"}</span>
                  {#if peer.requiresAuthentication}
                    <span class="pill" data-tone="warn">Auth required</span>
                  {:else}
                    <span class="pill" data-tone="ok">Open</span>
                  {/if}
                  {#if peer.credentialProfileId}
                    <span class="pill" data-tone="ok">Credential bound</span>
                  {/if}
                </div>
                <span class="meta-line">{peer.cardName}</span>
                <span class="meta-line">{peer.cardUrl}</span>
                {#if peer.securitySchemeNames.length > 0}
                  <span class="meta-line">Schemes: {peer.securitySchemeNames.join(", ")}</span>
                {/if}
              </div>
              {#if pendingPeerRemove?.id === peer.id}
                <div class="action-row">
                  <button type="button" class="danger" disabled={busy} onclick={() => void handleRemovePeer()}>
                    {busy ? "Removing..." : "Confirm remove"}
                  </button>
                  <button type="button" disabled={busy} onclick={() => { pendingPeerRemove = null; }}>Cancel</button>
                </div>
              {:else}
                <button type="button" disabled={busy} onclick={() => { pendingPeerRemove = { id: peer.id, alias: peer.alias }; }}>
                  Remove
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      <form class="field-grid" onsubmit={(e) => void handleRegisterPeer(e)} novalidate>
        <div class="field">
          <label for="a2a-peer-url">Agent card URL</label>
          <input id="a2a-peer-url" type="url" bind:value={peerUrl} disabled={busy} placeholder="https://peer.example/.well-known/agent-card.json" required />
        </div>
        <div class="field">
          <label for="a2a-peer-alias">Alias (optional)</label>
          <input id="a2a-peer-alias" type="text" maxlength={64} bind:value={peerAlias} disabled={busy} placeholder="reviewer" />
        </div>
        <div class="action-row">
          <button type="submit" class="primary" disabled={busy}>{busy ? "Registering..." : "Register peer"}</button>
        </div>
      </form>
    </div>

    <div class="settings-card">
      <div class="card-head-row">
        <h3 class="card-heading">Inbound Credentials ({inboundTokens.length})</h3>
      </div>
      {#if oneTimeToken}
        <div class="confirm-box" role="status">
          <p>New inbound credential (shown once)</p>
          <div class="copy-line">
            <code>{oneTimeToken}</code>
            <button type="button" class="primary" onclick={() => void copyText("token", oneTimeToken)}>
              {copiedKey === "token" ? "Copied" : "Copy token"}
            </button>
            <button type="button" onclick={() => { oneTimeToken = ""; }}>Dismiss</button>
          </div>
        </div>
      {/if}
      {#if pendingTokenRemove}
        <div class="confirm-box" role="alert">
          <p>Revoke <strong>{pendingTokenRemove.label}</strong>? Remote peers using it lose access immediately.</p>
          <div class="action-row">
            <button type="button" class="danger" disabled={busy} onclick={() => void handleRemoveToken()}>
              {busy ? "Revoking..." : "Confirm revoke"}
            </button>
            <button type="button" disabled={busy} onclick={() => { pendingTokenRemove = null; }}>Cancel</button>
          </div>
        </div>
      {/if}
      {#if inboundTokens.length === 0}
        <p class="status-msg">No inbound credentials minted.</p>
      {:else}
        <ul class="item-list" aria-label="Inbound A2A credentials">
          {#each inboundTokens as tok (tok.id)}
            <li class="item-row">
              <div class="item-copy">
                <div class="badge-row">
                  <strong>{tok.label}</strong>
                  <span class="pill">{tok.scope}</span>
                  <span class="meta-line">{shortA2AId(tok.id)}</span>
                </div>
                <span class="meta-line">Created: {formatTimestamp(tok.createdAt)}</span>
              </div>
              <button type="button" class="danger" disabled={busy} onclick={() => { pendingTokenRemove = { id: tok.id, label: tok.label }; }}>
                Revoke
              </button>
            </li>
          {/each}
        </ul>
      {/if}
      <form class="field-grid" onsubmit={(e) => void handleCreateToken(e)} novalidate>
        <div class="field">
          <label for="a2a-token-label">Label</label>
          <input id="a2a-token-label" type="text" maxlength={80} bind:value={tokenLabel} disabled={busy} required />
        </div>
        <div class="field">
          <label for="a2a-token-scope">Max scope</label>
          <select id="a2a-token-scope" bind:value={tokenScope} disabled={busy}>
            <option value="read">read</option>
            <option value="write">write</option>
            <option value="exec">exec</option>
          </select>
        </div>
        <div class="action-row">
          <button type="submit" class="primary" disabled={busy}>{busy ? "Creating..." : "Create inbound credential"}</button>
        </div>
      </form>
    </div>

    <div class="settings-card">
      <h3 class="card-heading">Outbound Credentials ({credentials.length})</h3>
      {#if credentials.length === 0}
        <p class="status-msg">No outbound credentials stored. Peer secrets stay in the private host credential store.</p>
      {:else}
        <ul class="item-list" aria-label="Outbound A2A credentials">
          {#each credentials as cred (cred.id)}
            <li class="item-row">
              <div class="item-copy">
                <div class="badge-row">
                  <strong>{cred.label}</strong>
                  <span class="pill">{cred.kind}</span>
                  {#if cred.schemeName}<span class="pill">{cred.schemeName}</span>{/if}
                  {#if cred.headerName}<span class="pill">{cred.headerName}</span>{/if}
                </div>
                <span class="meta-line">Peer: {shortA2AId(cred.agentId)}</span>
                {#if cred.expiresAt}
                  <span class="meta-line">Expires: {formatTimestamp(cred.expiresAt)}</span>
                {/if}
              </div>
            </li>
          {/each}
        </ul>
      {/if}
    </div>

    <div class="settings-card">
      <h3 class="card-heading">Recent Tasks ({tasks.length})</h3>
      {#if tasks.length === 0}
        <p class="status-msg">No A2A tasks recorded for this host.</p>
      {:else}
        <div class="table-wrap">
          <table class="data-table" aria-label="Recent A2A tasks">
            <thead>
              <tr>
                <th scope="col">Task</th>
                <th scope="col">State</th>
                <th scope="col">Scope</th>
                <th scope="col">Updated</th>
              </tr>
            </thead>
            <tbody>
              {#each tasks as task (task.id)}
                <tr>
                  <td class="nowrap"><code>{shortA2AId(task.id)}</code></td>
                  <td>
                    <span class="pill" data-tone={task.active ? "ok" : "neutral"}>{a2aTaskLabel(task.state)}</span>
                  </td>
                  <td>{task.scope}</td>
                  <td class="nowrap">{formatTimestamp(task.updatedAt)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>

    <div class="settings-card">
      <h3 class="card-heading">A2A Activity ({activity.length})</h3>
      {#if activity.length === 0}
        <p class="status-msg">No A2A audit entries recorded.</p>
      {:else}
        <div class="table-wrap">
          <table class="data-table" aria-label="Recent A2A audit entries">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Action</th>
                <th scope="col">Target</th>
                <th scope="col">Detail</th>
              </tr>
            </thead>
            <tbody>
              {#each activity as row}
                <tr>
                  <td class="nowrap">{formatTimestamp(row.ts)}</td>
                  <td><code>{row.action ?? "-"}</code></td>
                  <td class="wrap-cell">{row.target ?? "-"}</td>
                  <td class="wrap-cell">{row.detail ?? "-"}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </div>
  {/if}
</div>
