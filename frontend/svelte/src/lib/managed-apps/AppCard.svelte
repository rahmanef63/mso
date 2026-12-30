<script lang="ts">
  import { brandFor, dashboardLink } from "./appdeck-catalog";
  import { appTone, isRunning, lifecycleActions } from "./appdeck-view";
  import { type ManagedAppItem } from "./managed-apps-api";

  let {
    app,
    selected = false,
    busy = false,
    onopen,
    onstart,
    onstop,
  }: {
    app: ManagedAppItem;
    selected?: boolean;
    busy?: boolean;
    onopen: (id: string) => void;
    onstart: (id: string) => void;
    onstop: (id: string) => void;
  } = $props();

  let confirmStop = $state(false);
  let brand = $derived(brandFor(app.id, app.name));
  let tone = $derived(appTone(app));
  let running = $derived(isRunning(app));
  let actions = $derived(lifecycleActions(app, app.supportedActions));
  let dashboard = $derived(dashboardLink(app, brand.port));
</script>

<article class="app-card" data-tone={tone} data-selected={selected ? "true" : "false"}>
  <div class="card-head">
    <span class="mark" style={`background:${brand.gradient}`} aria-hidden="true">{brand.glyph}</span>
    <div class="card-title">
      <h3>{brand.name}</h3>
      <p class="tagline">{app.description || brand.tagline}</p>
    </div>
    <span class="health" data-tone={tone}>
      <span class="dot" aria-hidden="true"></span>
      {app.state}
    </span>
  </div>

  <dl class="facts">
    {#if app.version}
      <div><dt>Version</dt><dd><code>{app.version.replace(/^v/i, "")}</code></dd></div>
    {/if}
    <div><dt>Runtime</dt><dd>{app.installed ? app.installationType : "not installed"}</dd></div>
    {#if running && brand.port > 0}
      <div><dt>Port</dt><dd><code>{brand.port}</code></dd></div>
    {/if}
    {#if app.domainDiagnostic}
      <div class="wide"><dt>Domain</dt><dd>{app.domainDiagnostic}</dd></div>
    {/if}
  </dl>

  {#if app.diagnostic}
    <p class="diag" role="note">{app.diagnostic}</p>
  {/if}

  <div class="card-actions">
    {#if app.installed && actions.start}
      <button class="primary" disabled={busy} onclick={() => onstart(app.id)}>Start</button>
    {/if}
    {#if actions.stop}
      {#if confirmStop}
        <button class="danger" disabled={busy} onclick={() => { confirmStop = false; onstop(app.id); }}>
          Confirm stop
        </button>
        <button class="ghost" onclick={() => { confirmStop = false; }}>Cancel</button>
      {:else}
        <button disabled={busy} onclick={() => { confirmStop = true; }}>Stop</button>
      {/if}
    {/if}
    {#if dashboard}
      <a class="link" href={dashboard} target="_blank" rel="noopener noreferrer">Open</a>
    {/if}
    <button class="ghost" disabled={busy} onclick={() => onopen(app.id)} aria-haspopup="dialog">
      Details
    </button>
  </div>

</article>

<style>
  .app-card {
    display: grid; gap: 0.625rem; min-width: 0; padding: var(--feature-gap, 0.75rem);
    border: 1px solid var(--border); border-radius: var(--feature-panel-radius, 0.75rem); background: var(--feature-panel, var(--panel));
  }
  .app-card[data-selected="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent) inset; }
  .card-head { display: flex; align-items: flex-start; gap: 0.625rem; min-width: 0; }
  .mark {
    display: inline-grid; place-items: center; flex: 0 0 auto; width: 2.25rem; height: 2.25rem;
    border-radius: var(--ui-control-radius); color: #fff; font-size: 0.875rem; font-weight: 700;
  }
  .card-title { display: grid; gap: 0.125rem; min-width: 0; flex: 1 1 auto; }
  .card-title h3 { margin: 0; font-size: 1rem; line-height: 1.25; color: var(--text); overflow-wrap: anywhere; }
  .tagline { overflow-wrap: anywhere; margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .health {
    display: inline-flex; align-items: center; gap: 0.375rem; flex: 0 0 auto;
    font-size: 0.75rem; color: var(--muted); text-transform: capitalize;
  }
  .dot { width: 0.5rem; height: 0.5rem; border-radius: 999px; background: var(--muted); }
  .health[data-tone="ok"] .dot { background: var(--ok); }
  .health[data-tone="danger"] .dot { background: var(--danger); }
  .health[data-tone="warn"] .dot { background: var(--warn); }
  .facts { display: flex; flex-wrap: wrap; gap: 0.375rem 1rem; margin: 0; font-size: 0.8125rem; }
  .app-card .facts div { background: transparent; border: none; padding: 0; display: flex; align-items: baseline; flex-wrap: wrap; gap: 0.375rem; min-width: 0; }
  .facts .wide { flex: 1 1 100%; }
  .facts dt { color: var(--muted); font-size: inherit; text-transform: none; letter-spacing: normal; }
  .facts dd { font-size: inherit; margin: 0; color: var(--text); overflow-wrap: anywhere; }
  .diag { overflow-wrap: anywhere; margin: 0; font-size: 0.8125rem; color: var(--warn); }
  .card-actions { align-self: end; display: flex; flex-wrap: wrap; gap: 0.5rem; }
  .card-actions button, .link {
    display: inline-flex; align-items: center; justify-content: center; min-height: var(--ui-control-height, 2rem);
    padding: 0 0.75rem; border: 1px solid var(--border); border-radius: var(--ui-control-radius);
    background: var(--panel-solid); color: var(--text); font-size: var(--feature-command-type); font-weight: 600;
    text-decoration: none; cursor: pointer;
  }
  .card-actions .primary { background: var(--accent); border-color: var(--accent); color: var(--accent-text); }
  .card-actions .danger { border-color: var(--danger); color: var(--danger); background: var(--danger-bg); }
  .card-actions .ghost { background: transparent; }
  .card-actions button:disabled { opacity: 0.55; cursor: not-allowed; }
  .card-actions button, .link {
    transition: background-color var(--dur-fast) var(--ease-standard), border-color var(--dur-fast) var(--ease-standard), color var(--dur-fast) var(--ease-standard);
  }
  .card-actions button:enabled:hover:not(.primary), .link:hover { background: var(--fill); }
  .card-actions .primary:enabled:hover { filter: brightness(1.06); }
  .card-actions button:focus-visible, .link:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
  @container feature (max-width: 400px) {
    .card-actions > :is(button, a) { flex: 1 1 auto; }
    .card-head { flex-wrap: wrap; }
    .health { order: 3; }
    .card-title { flex: 1 1 8rem; }
  }
</style>
