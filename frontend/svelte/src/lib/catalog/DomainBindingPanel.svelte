<script lang="ts">
  import { untrack } from "svelte";
  import {
    bindShellAppDomain, domainMessage, readShellAppDomain,
    type AppDomainRecord, type AppDomainTarget, type DomainProviderId,
  } from "./catalog-domain-api.ts";
  import {
    DOMAIN_PROVIDER_IDS, hostnameFromUrl, providerBlockReason, providerLabel, targetFor,
  } from "./catalog-shell-model.ts";

  let {
    appId,
    appTitle,
    appUrl,
    onDone,
    onCancel,
  }: {
    appId: string;
    appTitle: string;
    appUrl: string;
    onDone: () => void;
    onCancel: () => void;
  } = $props();

  let provider = $state<DomainProviderId>("custom");
  // The app address is a prop; seed the field once instead of tracking later edits.
  let hostname = $state(untrack(() => hostnameFromUrl(appUrl)));
  let zoneName = $state("");
  let targetValue = $state("");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let record = $state<AppDomainRecord | null>(null);

  let target = $derived(targetFor(targetValue));
  let recordType = $derived<"A" | "CNAME">(target?.kind === "ipv4" ? "A" : "CNAME");
  let blocked = $derived(providerBlockReason(provider, recordType));
  let canSubmit = $derived(!busy && hostname.trim().length > 0 && target !== null && blocked === null);

  async function check() {
    if (busy) return;
    busy = true;
    error = null;
    try {
      record = await readShellAppDomain(appId, new AbortController().signal);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : domainMessage(502);
    } finally {
      busy = false;
    }
  }

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (!canSubmit || !target) return;
    busy = true;
    error = null;
    try {
      const next: AppDomainTarget = target;
      record = await bindShellAppDomain(appId, {
        provider, hostname: hostname.trim(), target: next,
        ...(zoneName.trim() ? { zoneName: zoneName.trim() } : {}),
      }, new AbortController().signal);
      if (record.phase === "ready") onDone();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : domainMessage(502);
    } finally {
      busy = false;
    }
  }
</script>

<section class="domain" aria-labelledby="domain-title">
  <h4 id="domain-title">Publish a hostname for {appTitle}</h4>
  <p class="hint">
    MSO probes this app on loopback first, then writes DNS, confirms the route and verifies it. A name is never
    published for an app that does not answer locally.
  </p>

  <form onsubmit={submit} novalidate class="domain-form">
    <div class="field">
      <label for="domain-provider">DNS provider</label>
      <select id="domain-provider" bind:value={provider} disabled={busy}>
        {#each DOMAIN_PROVIDER_IDS as id (id)}
          <option value={id}>{providerLabel(id)}</option>
        {/each}
      </select>
    </div>
    <div class="field">
      <label for="domain-hostname">Hostname</label>
      <input id="domain-hostname" bind:value={hostname} maxlength="253" placeholder="app.example.com" disabled={busy} />
    </div>
    <div class="field">
      <label for="domain-zone">DNS zone (optional)</label>
      <input id="domain-zone" bind:value={zoneName} maxlength="253" placeholder="example.com" disabled={busy} />
    </div>
    <div class="field">
      <label for="domain-target">Record target</label>
      <input id="domain-target" bind:value={targetValue} maxlength="253" placeholder="203.0.113.10 or ingress.example.com" disabled={busy} />
      <p class="hint">Target decides the record type: an IPv4 address needs an A record, a name needs a CNAME.</p>
    </div>

    {#if blocked}
      <p class="feedback pending" role="status">{blocked}</p>
    {/if}
    {#if error}<p class="feedback error" role="alert">{error}</p>{/if}

    {#if record}
      <dl class="record" aria-label="Domain status">
        <div><dt>Hostname</dt><dd><code>{record.hostname}</code></dd></div>
        <div><dt>Phase</dt><dd>{record.phase}</dd></div>
        <div><dt>Provider</dt><dd>{record.provider ?? "none"}</dd></div>
        {#if record.dnsAction}<div><dt>DNS</dt><dd>{record.dnsAction}</dd></div>{/if}
        {#if record.routeAction}<div><dt>Route</dt><dd>{record.routeAction}</dd></div>{/if}
        {#if record.error}<div><dt>Reason</dt><dd>{record.error}</dd></div>{/if}
      </dl>
    {/if}

    <div class="actions">
      <button type="submit" class="primary" disabled={!canSubmit}>{busy ? "Working..." : "Publish hostname"}</button>
      <button type="button" disabled={busy} onclick={check}>Re-check status</button>
      <button type="button" class="ghost" disabled={busy} onclick={onCancel}>Close</button>
    </div>
  </form>
</section>

<style>
  .domain { display: grid; gap: 0.5rem; min-width: 0; }
  h4 { margin: 0; font-size: 0.875rem; }
  .hint { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .domain-form { display: grid; gap: 0.5rem; min-width: 0; }
  .field { display: grid; gap: 0.125rem; min-width: 0; }
  label { font-size: 0.8125rem; font-weight: 600; color: var(--text); }
  input, select { width: 100%; min-width: 0; }
  .record { display: grid; gap: 0.25rem; margin: 0; }
  .record dt { font-size: 0.6875rem; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); }
  .record dd { margin: 0; font-size: 0.8125rem; overflow-wrap: anywhere; }
  .actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .actions button { min-height: var(--ui-control-height); }
  .ghost { background: transparent; }
  button, input, select { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, input, select):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
