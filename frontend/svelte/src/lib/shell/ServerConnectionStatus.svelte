<script lang="ts">
  import { checkServerConnection, type ServerConnectionProbe } from "./server-connection-status.ts";

  let { demo }: { demo: boolean } = $props();
  let online = $state(typeof navigator === "undefined" || navigator.onLine);
  let probe = $state<ServerConnectionProbe>({ kind: "checking" });
  let kind = $derived(demo ? "demo" : online ? probe.kind : "offline");
  const checkedTime = new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });

  $effect(() => {
    if (demo || !online) return;
    const controller = new AbortController();
    probe = { kind: "checking" };
    void checkServerConnection(controller.signal).then((result) => {
      if (!controller.signal.aborted) probe = result;
    }, () => {
      // Closing the panel or going offline cancels this probe.
    });
    return () => controller.abort();
  });

  function updateNetwork() {
    online = navigator.onLine;
  }
</script>

<svelte:window ononline={updateNetwork} onoffline={updateNetwork} />

<div class="connection" data-status={kind} role="status">
  <span class="indicator" aria-hidden="true"></span>
  <div class="connection-copy">
    <h3>Server connection</h3>
    {#if kind === "demo"}
      <p><strong>Demo mode.</strong> This workspace uses sample data.</p>
    {:else if kind === "offline"}
      <p><strong>Offline.</strong> Your browser reports no network connection.</p>
    {:else if probe.kind === "verified"}
      <p>
        <strong>Verified.</strong> Server responded at
        <time datetime={new Date(probe.checkedAt).toISOString()}>{checkedTime.format(probe.checkedAt)}</time>.
      </p>
    {:else if probe.kind === "unavailable"}
      <p>
        <strong>Unavailable.</strong>
        {probe.accessDenied ? "This session could not access server metrics." : "Could not verify the server response."}
      </p>
    {:else}
      <p>Checking server response…</p>
    {/if}
  </div>
</div>

<style>
  .connection {
    display: flex;
    align-items: flex-start;
    gap: 0.75rem;
    padding: 0.875rem 1rem;
    background: var(--surface);
    border-block-end: 1px solid var(--border);
    color: var(--text);
  }

  .indicator {
    flex: 0 0 0.5rem;
    block-size: 0.5rem;
    margin-block-start: 0.375rem;
    border-radius: 50%;
    background: var(--muted);
  }

  .connection[data-status="verified"] .indicator { background: var(--ok); }
  .connection[data-status="demo"] .indicator { background: var(--accent); }
  .connection[data-status="offline"] .indicator,
  .connection[data-status="unavailable"] .indicator { background: var(--warn); }

  .connection-copy { min-inline-size: 0; }

  h3 {
    margin: 0;
    font-size: 0.8125rem;
    font-weight: 650;
    line-height: 1.25;
  }

  p {
    margin: 0.25rem 0 0;
    color: var(--muted);
    font-size: 0.8125rem;
    line-height: 1.4;
    overflow-wrap: anywhere;
  }

  strong { font-weight: 650; }
  time { font-variant-numeric: tabular-nums; }
</style>
