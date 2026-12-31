<script lang="ts">
  import { onDestroy } from "svelte";
  import {
    ApiError,
    OAUTH_PROVIDERS,
    pollProviderOAuth,
    startProviderOAuth,
    type OAuthProviderId,
    type OAuthStart,
  } from "./settings-oauth-api.ts";

  let {
    role = null,
    connected = false,
    onConnected,
  }: {
    role?: "viewer" | "operator" | "owner" | null;
    connected?: boolean;
    onConnected?: () => void;
  } = $props();

  let isOwner = $derived(role === "owner");
  let provider = $state<OAuthProviderId>("openai");
  let starting = $state(false);
  let flow = $state<OAuthStart | null>(null);
  let selectAfterConnect = $state(false);
  let error = $state<string | null>(null);
  let notice = $state<string | null>(null);
  let copied = $state(false);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let disposed = false;
  /** Bumped when a sign-in ends, so a poll still in flight cannot act on the next one. */
  let attempt = 0;

  function stopPolling() {
    if (timer) clearTimeout(timer);
    timer = null;
    attempt++;
    flow = null;
    starting = false;
    selectAfterConnect = false;
  }

  function schedule(intervalMs: number, select: boolean) {
    const run = attempt;
    timer = setTimeout(async () => {
      if (disposed) return;
      try {
        const result = await pollProviderOAuth(provider, select, new AbortController().signal);
        if (disposed) return;
        if (result.status === "connected") {
          stopPolling();
          notice = select
            ? `Connected ${result.slug} and made it the active provider.`
            : `Connected ${result.slug}. The current active provider was kept.`;
          onConnected?.();
          return;
        }
      } catch (err) {
        if (disposed || run !== attempt) return;
        // A rejected poll (expired flow, revoked session) ends the attempt; a network
        // blip does not, so it keeps polling on the same cadence.
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          stopPolling();
          error = err.message;
          return;
        }
      }
      if (!disposed && flow && run === attempt) schedule(intervalMs, select);
    }, intervalMs);
  }

  async function start(select: boolean) {
    if (!isOwner || starting || flow) return;
    starting = true;
    error = null;
    notice = null;
    selectAfterConnect = select;
    try {
      const started = await startProviderOAuth(provider, new AbortController().signal);
      if (disposed) return;
      flow = started;
      starting = false;
      if (typeof window !== "undefined") {
        window.open(started.verificationUrl, "_blank", "noopener,noreferrer");
      }
      schedule(started.intervalMs, select);
    } catch (err) {
      if (disposed) return;
      error = err instanceof ApiError ? err.message : "Could not start sign-in.";
      starting = false;
      selectAfterConnect = false;
    }
  }

  async function copyCode() {
    if (!flow) return;
    try {
      await navigator.clipboard.writeText(flow.userCode);
      copied = true;
      setTimeout(() => { copied = false; }, 2000);
    } catch {
      error = "Clipboard copy failed. Select the code and copy it manually.";
    }
  }

  onDestroy(() => {
    disposed = true;
    if (timer) clearTimeout(timer);
  });
</script>

<div class="settings-card" data-oauth-state={flow ? "waiting" : connected ? "connected" : "idle"}>
  <div class="head-row">
    <h3 class="card-heading">Subscription Sign-In (OAuth)</h3>
    {#if connected}
      <span class="pill" data-tone="ok">Connected</span>
    {/if}
  </div>
  <p class="status-msg">
    Sign in to a subscription provider with a device code. Connecting stores the token bundle
    server-side and does not change the active provider unless you choose Connect and use.
  </p>

  {#if !isOwner}
    <p class="feedback pending">Owner role is required to connect a subscription provider.</p>
  {:else if flow}
    <div class="flow-box" role="status">
      <p>Enter this code at
        <a href={flow.verificationUrl} target="_blank" rel="noopener noreferrer">{flow.verificationUrl}</a>
      </p>
      <div class="copy-row">
        <code class="device-code">{flow.userCode}</code>
        <button type="button" onclick={() => void copyCode()}>{copied ? "Copied" : "Copy code"}</button>
      </div>
      <p class="status-msg">{selectAfterConnect ? "Waiting to connect and switch the active provider." : "Waiting to connect. The current provider stays active."}</p>
      <button type="button" onclick={stopPolling}>Cancel</button>
    </div>
  {:else}
    <div class="field">
      <label for="oauth-provider">Provider</label>
      <select
        id="oauth-provider"
        value={provider}
        disabled={starting}
        onchange={(e) => { provider = (e.currentTarget as HTMLSelectElement).value as OAuthProviderId; }}
      >
        {#each OAUTH_PROVIDERS as row (row.id)}
          <option value={row.id}>{row.label}</option>
        {/each}
      </select>
    </div>
    <div class="action-row">
      <button type="button" disabled={starting} onclick={() => void start(false)}>
        {starting ? "Starting..." : "Connect"}
      </button>
      <button type="button" class="primary" disabled={starting} onclick={() => void start(true)}>
        {starting ? "Starting..." : "Connect and use"}
      </button>
    </div>
    <p class="status-msg">
      Connect keeps the current provider and model. Connect and use switches the active provider
      to the account's first available Codex model after authorization.
    </p>
  {/if}

  {#if notice}<p class="feedback ok" role="status">{notice}</p>{/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
</div>

<style>
  .settings-card {
    display: grid;
    gap: 0.75rem;
    padding: 0.875rem 1rem;
    background: var(--panel-solid);
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    min-width: 0;
  }
  .card-heading { margin: 0; font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .head-row { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .status-msg { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .pill {
    display: inline-block;
    padding: 0.125rem 0.5rem;
    border-radius: 999px;
    border: 1px solid var(--border);
    font-size: 0.72rem;
    color: var(--muted);
  }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .field { display: grid; gap: 0.25rem; max-width: 22rem; min-width: 0; }
  .field label { font-size: 0.78rem; color: var(--muted); }
  .field select {
    min-height: 2.25rem;
    padding: 0.35rem 0.5rem;
    font: inherit;
    font-size: 0.875rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    transition: background-color var(--dur-fast) var(--ease-standard);
  }
  .action-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .flow-box {
    display: grid;
    gap: 0.5rem;
    padding: 0.625rem 0.75rem;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius);
    background: var(--surface);
    min-width: 0;
  }
  .flow-box p { margin: 0; font-size: 0.8125rem; overflow-wrap: anywhere; }
  .flow-box a { color: var(--accent); }
  .copy-row { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
  .device-code { font-size: 1rem; letter-spacing: 0.12em; font-family: var(--font-mono, monospace); }
  button {
    min-height: 2.25rem;
    padding: 0.35rem 0.75rem;
    font: inherit;
    font-size: 0.8125rem;
    color: var(--text);
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--ui-control-radius);
    cursor: pointer;
    transition: background-color var(--dur-fast) var(--ease-standard);
  }
  button.primary { color: var(--accent-text); background: var(--accent); border-color: transparent; }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  .feedback { margin: 0; font-size: 0.8125rem; }
  .feedback.ok { color: var(--ok); }
  .feedback.error { color: var(--danger); }
  .feedback.pending { color: var(--muted); }
  @media (pointer: coarse) {
    button, .field select { min-height: 2.75rem; }
  }
</style>
