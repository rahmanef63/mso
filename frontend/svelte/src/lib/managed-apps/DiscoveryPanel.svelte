<script lang="ts">
  import type { AuxState } from "./appdeck-overview";
  import type { DiscoverySnapshot, TunnelSnapshot } from "./appdeck-schema";
  import { runProbe } from "./appdeck-api";
  import { buildProbeRequest, initialProbeDraft, type ProbeResult } from "./appdeck-probe";
  import { fmtStamp } from "./appdeck-view";

  let {
    discovery,
    tunnels,
    ondiscover,
    ontunnels,
  }: {
    discovery: AuxState<DiscoverySnapshot>;
    tunnels: AuxState<TunnelSnapshot>;
    ondiscover: () => void;
    ontunnels: () => void;
  } = $props();

  let found = $derived(discovery.kind === "ready" ? discovery.data.apps : []);

  // Remote probe: owner-only POST, rate limited upstream, so it stays behind an
  // explicit button instead of running with the local scan.
  let draft = $state(initialProbeDraft());
  let probe = $state.raw<ProbeResult | null>(null);
  let probing = $state(false);
  let probeError = $state<string | null>(null);
  let abort: AbortController | undefined;

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (probing) return;
    const built = buildProbeRequest(draft);
    if (!built.ok) {
      probeError = built.error;
      probe = null;
      return;
    }
    abort?.abort();
    const controller = new AbortController();
    abort = controller;
    probing = true;
    probeError = null;
    try {
      probe = await runProbe(built.request, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      probe = null;
      probeError = error instanceof Error ? error.message : "The remote probe failed.";
    } finally {
      if (!controller.signal.aborted) probing = false;
    }
  }
</script>

<section class="discovery" aria-labelledby="discovery-heading">
  <div class="row">
    <h3 id="discovery-heading">Discover local hosts</h3>
    <div class="actions">
      <button disabled={discovery.kind === "loading"} onclick={ondiscover}>
        {discovery.kind === "loading" ? "Scanning..." : "Discover local hosts"}
      </button>
      <button class="ghost" disabled={tunnels.kind === "loading"} onclick={ontunnels}>Refresh tunnels</button>
    </div>
  </div>

  {#if discovery.kind === "idle"}
    <p class="hint">
      Scans this host for containers, user services and state directories that the deck does not already own.
      Owner access is required.
    </p>
  {:else if discovery.kind === "loading"}
    <p class="hint" role="status">Scanning Docker, user services and state directories...</p>
  {:else if discovery.kind === "error"}
    <p class="feedback error" role="alert">{discovery.message}</p>
  {:else}
    <p class="hint" role="status">
      {found.length} local {found.length === 1 ? "runtime" : "runtimes"} found.
      Docker {discovery.data.dockerAvailable ? "available" : "not available"}.
      <span class="muted">Scanned {fmtStamp(discovery.data.checkedAt)}</span>
    </p>
    {#if found.length > 0}
      <ul class="found">
        {#each found as item (item.id)}
          <li>
            <div class="found-head">
              <strong>{item.name}</strong>
              <span class="pill">{item.ownership}</span>
              <span class="pill" data-on={item.running ? "yes" : "no"}>{item.running ? "running" : "stopped"}</span>
            </div>
            <p class="found-desc">{item.description}</p>
            {#if item.detectedEndpoint}<p class="found-meta"><code>{item.detectedEndpoint}</code></p>{/if}
            {#if item.detectedPath}<p class="found-meta"><code>{item.detectedPath}</code></p>{/if}
            <p class="found-meta">{item.hint}</p>
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  {#if tunnels.kind === "error"}
    <p class="feedback pending" role="status">{tunnels.message}</p>
  {:else if tunnels.kind === "ready" && tunnels.data.tunnels.length > 0}
    <ul class="tunnels" aria-label="SSH tunnels">
      {#each tunnels.data.tunnels as tunnel (tunnel.id)}
        <li>
          <span class="pill" data-on={tunnel.active ? "yes" : "no"}>{tunnel.active ? "active" : "stopped"}</span>
          <span>{tunnel.title || tunnel.appId}</span>
          <code>{tunnel.localUrl}</code>
        </li>
      {/each}
    </ul>
  {/if}

  <form class="probe" onsubmit={submit} aria-labelledby="probe-heading">
    <h4 id="probe-heading">Probe a remote host</h4>
    <p class="hint">
      Check reachability, cookie isolation and support for embedding. You can also test your SSH key and login.
    </p>
    <fieldset class="modes">
      <legend>Target</legend>
      <label>
        <input type="radio" value="ssh-tunnel" bind:group={draft.mode} />
        SSH tunnel
      </label>
      <label>
        <input type="radio" value="https-url" bind:group={draft.mode} />
        Public HTTPS
      </label>
    </fieldset>

    {#if draft.mode === "https-url"}
      <label class="field">
        <span>HTTPS URL</span>
        <input type="url" bind:value={draft.url} placeholder="https://n8n.example.com" />
      </label>
    {:else}
      <div class="grid">
        <label class="field">
          <span>SSH user</span>
          <input type="text" bind:value={draft.sshUser} placeholder="ubuntu" autocomplete="off" />
        </label>
        <label class="field">
          <span>SSH host</span>
          <input type="text" bind:value={draft.sshHost} placeholder="192.168.1.50" autocomplete="off" />
        </label>
        <label class="field">
          <span>SSH port</span>
          <input type="number" min="1" max="65535" bind:value={draft.sshPort} />
        </label>
        <label class="field">
          <span>Remote port</span>
          <input type="number" min="1" max="65535" bind:value={draft.remotePort} placeholder="5678" />
        </label>
        <label class="field">
          <span>Local port</span>
          <input type="number" min="1024" max="65535" bind:value={draft.localPort} />
        </label>
        <label class="field">
          <span>Identity file (optional)</span>
          <input type="text" bind:value={draft.identityFile} placeholder="~/.ssh/id_ed25519" autocomplete="off" />
        </label>
      </div>
      <label class="check">
        <input type="checkbox" bind:checked={draft.testSsh} />
        Test the SSH login
      </label>
    {/if}

    <div class="actions">
      <button class="primary" type="submit" disabled={probing}>
        {probing ? "Probing..." : "Run probe"}
      </button>
    </div>

    {#if probeError}
      <p class="feedback error" role="alert">{probeError}</p>
    {:else if probe}
      <div class="result" role="status">
        <p class="found-head">
          <span class="pill" data-on={probe.ok ? "yes" : "no"}>{probe.ok ? "ready" : "needs attention"}</span>
          <span>{probe.summary}</span>
        </p>
        <ul class="checks">
          {#each probe.checks as check (check.label)}
            <li data-status={check.status}>
              <span class="pill" data-on={check.status === "ok" ? "yes" : "no"}>{check.status}</span>
              <div>
                <strong>{check.label}</strong>
                <p>{check.detail}</p>
              </div>
            </li>
          {/each}
        </ul>
        {#if probe.recommendation?.tunnelCommand}
          <p class="found-meta"><code>{probe.recommendation.tunnelCommand}</code></p>
        {/if}
        {#if probe.recommendation?.suggestedUrl}
          <p class="found-meta">
            Suggested address: <code>{probe.recommendation.suggestedUrl}</code>
            {#if probe.recommendation.embedMode === "remote"}(open in its own tab, do not embed){/if}
          </p>
        {/if}
      </div>
    {/if}
  </form>
</section>

<style>
  .discovery { display: grid; gap: 0.5rem; min-width: 0; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); }
  .row { display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  h3 { margin: 0; font-size: var(--feature-type); color: var(--text); }
  h4 { margin: 0; font-size: 0.9375rem; color: var(--text); }
  .actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  button {
    min-height: var(--ui-control-height); padding: 0 0.75rem; border: 1px solid var(--border); border-radius: var(--ui-control-radius);
    background: var(--panel-solid); color: var(--text); font-size: var(--feature-command-type); font-weight: 600; cursor: pointer;
  }
  button:disabled { opacity: 0.55; cursor: not-allowed; }
  button {
    transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
  }
  button:enabled:hover:not(.primary) { background: var(--fill); }
  button.primary:enabled:hover { filter: brightness(1.06); }
  button:focus-visible, input:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
  button.ghost { background: transparent; }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--accent-text); }
  .hint { margin: 0; font-size: 0.875rem; color: var(--text); overflow-wrap: anywhere; }
  .muted { display: block; font-size: 0.75rem; color: var(--muted); }
  .found, .tunnels, .checks { list-style: none; display: grid; gap: 0.5rem; margin: 0.25rem 0 0; padding: 0; }
  .found li, .tunnels li, .checks li {
    display: grid; gap: 0.125rem; min-width: 0; padding: 0.5rem;
    border: 1px solid var(--border); border-radius: var(--ui-control-radius); background: var(--panel);
  }
  .tunnels li { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; font-size: 0.8125rem; }
  .checks li { grid-template-columns: auto minmax(0, 1fr); align-items: start; gap: 0.5rem; }
  .checks strong { font-size: 0.8125rem; color: var(--text); }
  .checks p { margin: 0; font-size: 0.8125rem; color: var(--muted); overflow-wrap: anywhere; }
  .found-head { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
  .found-desc, .found-meta { margin: 0; font-size: 0.8125rem; color: var(--muted); overflow-wrap: anywhere; }
  .pill {
    padding: 0.0625rem 0.4375rem; border: 1px solid var(--border); border-radius: 999px;
    font-size: 0.6875rem; color: var(--muted);
  }
  .pill[data-on="yes"] { color: var(--ok); border-color: var(--ok); background: var(--ok-bg); }
  .pill[data-on="no"] { color: var(--muted); }
  .probe { display: grid; gap: 0.5rem; margin-top: 0.5rem; padding-top: 0.75rem; border-top: 1px solid var(--border); }
  .modes { min-width: 0; display: flex; gap: 0.75rem; flex-wrap: wrap; margin: 0; padding: 0; border: 0; }
  .modes legend { padding: 0; font-size: var(--feature-command-type); font-weight: 600; color: var(--text); }
  .modes input, .check input { min-height: 0; padding: 0; margin: 0; width: 1rem; height: 1rem; flex: none; }
  .modes label, .check { min-height: var(--ui-control-height); display: inline-flex; align-items: center; gap: 0.375rem; font-size: 0.8125rem; color: var(--text); }
  .modes label, .check { transition: color var(--dur-fast) var(--ease-standard); }
  .modes label:hover, .check:hover { color: var(--accent); }
  .grid { display: grid; gap: 0.5rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 11rem), 1fr)); }
  .field { display: grid; gap: 0.25rem; min-width: 0; }
  .field span { font-size: 0.75rem; font-weight: 600; color: var(--muted); }
  .field input { min-width: 0; min-height: var(--ui-control-height); }
  .result { display: grid; gap: 0.375rem; }
</style>
