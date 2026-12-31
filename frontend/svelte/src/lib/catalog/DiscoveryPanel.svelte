<script lang="ts">
  import {
    discoverLocalHosts, probeAppAddress, probeRequestForAddress, sshTunnelRequest, domainMessage,
    type DiscoverySnapshot, type ProbeResult,
  } from "./catalog-domain-api.ts";
  import type { DiscoveredApp } from "./catalog-shell-model.ts";

  let {
    onConnect,
  }: { onConnect: (prefill: { id: string; title: string; description: string; url: string; mode: "embed" | "tab" }) => void } = $props();

  let busy = $state(false);
  let error = $state<string | null>(null);
  let discovery = $state<DiscoverySnapshot | null>(null);
  let probe = $state<ProbeResult | null>(null);

  let address = $state("");
  let sshUser = $state("");
  let sshHost = $state("");
  let sshPort = $state("22");
  let remotePort = $state("");
  let localPort = $state("");

  let apps = $derived(discovery?.apps ?? []);

  async function scan() {
    if (busy) return;
    busy = true; error = null;
    try {
      discovery = await discoverLocalHosts(new AbortController().signal);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : domainMessage(502);
    } finally { busy = false; }
  }

  async function probeAddress() {
    const request = probeRequestForAddress(address);
    if (!request) { error = "Enter an HTTPS address or a loopback address such as http://127.0.0.1:8080."; return; }
    await runProbe(request);
  }

  async function probeSsh() {
    const request = sshTunnelRequest({ sshUser, sshHost, sshPort, remotePort, localPort, testSsh: true });
    if (!request) { error = "Fill the SSH user, host and remote port with a valid port number."; return; }
    await runProbe(request);
  }

  async function runProbe(request: Parameters<typeof probeAppAddress>[0]) {
    if (busy) return;
    busy = true; error = null; probe = null;
    try {
      probe = await probeAppAddress(request, new AbortController().signal);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : domainMessage(502);
    } finally { busy = false; }
  }

  function connect(app: DiscoveredApp) {
    const url = app.detectedEndpoint ?? "";
    if (!url) return;
    onConnect({
      id: `${app.id}-local`, title: `${app.name} (local)`, description: app.description, url,
      mode: url.startsWith("https://") ? "embed" : "tab",
    });
  }
</script>

<section class="discovery" aria-labelledby="catalog-discovery-title">
  <h4 id="catalog-discovery-title">Find a running app</h4>
  <p class="hint">
    Local discovery reads this host only: managed runtimes, Docker containers, listening ports and state
    directories. Nothing is installed, started or removed by a scan.
  </p>

  <div class="actions">
    <button type="button" disabled={busy} onclick={scan}>{busy ? "Working..." : "Scan this host"}</button>
  </div>

  {#if discovery}
    <p class="hint" role="status">
      {apps.length} {apps.length === 1 ? "runtime" : "runtimes"} found. Docker {discovery.dockerAvailable ? "available" : "not available"}.
    </p>
    {#if apps.length > 0}
      <ul class="found" aria-label="Discovered local apps">
        {#each apps as app (app.id)}
          <li>
            <div class="row">
              <strong>{app.name}</strong>
              <span class="pill" data-on={app.running ? "yes" : "no"}>{app.running ? "running" : "stopped"}</span>
              <span class="pill">{app.source}</span>
            </div>
            {#if app.detectedEndpoint}<code class="mono">{app.detectedEndpoint}</code>{/if}
            <p class="hint">{app.hint}</p>
            {#if app.detectedEndpoint && app.recommendedAction !== "install"}
              <button type="button" disabled={busy} onclick={() => connect(app)}>Connect this app</button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  {/if}

  <div class="probe">
    <div class="field">
      <label for="probe-address">Test an address</label>
      <input id="probe-address" bind:value={address} maxlength="2048" placeholder="https://app.example.com or http://127.0.0.1:8080" disabled={busy} />
    </div>
    <div class="actions">
      <button type="button" disabled={busy || !address.trim()} onclick={probeAddress}>Test address</button>
    </div>

    <details>
      <summary>Test an SSH tunnel</summary>
      <div class="grid">
        <div class="field"><label for="probe-ssh-user">SSH user</label><input id="probe-ssh-user" bind:value={sshUser} disabled={busy} /></div>
        <div class="field"><label for="probe-ssh-host">SSH host</label><input id="probe-ssh-host" bind:value={sshHost} disabled={busy} /></div>
        <div class="field"><label for="probe-ssh-port">SSH port</label><input id="probe-ssh-port" bind:value={sshPort} inputmode="numeric" disabled={busy} /></div>
        <div class="field"><label for="probe-remote-port">Remote port</label><input id="probe-remote-port" bind:value={remotePort} inputmode="numeric" disabled={busy} /></div>
        <div class="field"><label for="probe-local-port">Local port (optional)</label><input id="probe-local-port" bind:value={localPort} inputmode="numeric" disabled={busy} /></div>
      </div>
      <button type="button" disabled={busy || !sshUser.trim() || !sshHost.trim() || !remotePort.trim()} onclick={probeSsh}>Test SSH path</button>
    </details>
  </div>

  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}

  {#if probe}
    <div class="probe-result" role="status">
      <p><strong>{probe.summary}</strong></p>
      <ul class="checks">
        {#each probe.checks as check (check.label)}
          <li data-status={check.status}><strong>{check.label}</strong>: {check.detail}</li>
        {/each}
      </ul>
      {#if probe.recommendation?.suggestedUrl}
        <p class="hint">Suggested address: <code>{probe.recommendation.suggestedUrl}</code></p>
      {/if}
      {#if probe.recommendation?.tunnelCommand}
        <p class="hint">Tunnel command: <code>{probe.recommendation.tunnelCommand}</code></p>
      {/if}
    </div>
  {/if}
</section>

<style>
  .discovery { display: grid; gap: 0.625rem; min-width: 0; padding: 0.75rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); background: var(--panel-solid); }
  h4 { margin: 0; font-size: 0.875rem; }
  .hint { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .actions button { min-height: var(--ui-control-height); }
  .found, .checks { list-style: none; display: grid; gap: 0.375rem; margin: 0; padding: 0; }
  .found li { display: grid; gap: 0.25rem; padding: 0.5rem; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); background: var(--panel); min-width: 0; }
  .row { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; min-width: 0; }
  .mono { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .pill { padding: 0.0625rem 0.4375rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.6875rem; color: var(--muted); }
  .pill[data-on="yes"] { color: var(--ok); border-color: var(--ok); background: var(--ok-bg); }
  .probe { display: grid; gap: 0.375rem; }
  .grid { display: grid; gap: 0.375rem; grid-template-columns: 1fr; margin: 0.375rem 0; }
  .field { display: grid; gap: 0.125rem; min-width: 0; }
  label { font-size: 0.8125rem; font-weight: 600; color: var(--text); }
  input { width: 100%; min-width: 0; }
  details summary { cursor: pointer; font-size: 0.8125rem; font-weight: 600; }
  .checks li { font-size: 0.8125rem; color: var(--muted); overflow-wrap: anywhere; }
  .checks li[data-status="error"] { color: var(--danger); }
  .checks li[data-status="warn"] { color: var(--warn); }
  @container feature (min-width: 640px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); } }
  button, input, summary { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, input, summary):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
