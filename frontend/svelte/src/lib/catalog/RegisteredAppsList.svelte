<script lang="ts">
  import type { ShellAppRegistry, ShellAppRegistryRow } from "./catalog-registry-api.ts";
  import { safeExternalUrl, type CatalogCard } from "./catalog-model.ts";

  let {
    registry,
    catalog,
    busy,
    onDetails,
    onDisable,
  }: {
    registry: ShellAppRegistry;
    catalog: CatalogCard[];
    busy: boolean;
    onDetails: (card: CatalogCard) => void;
    onDisable: (id: string) => void;
  } = $props();

  let pending = $state<string | null>(null);
  let apps = $derived<ShellAppRegistryRow[]>(registry.apps);

  function ask(row: ShellAppRegistryRow) {
    if (pending === row.id) { onDisable(row.id); pending = null; return; }
    pending = row.id;
  }
</script>

<section class="registered" aria-labelledby="registered-apps-title">
  <h3 id="registered-apps-title">Connected apps on this host</h3>
  <ul class="list">
    {#each apps as app (app.id)}
      {@const card = catalog.find(row => row.kind === "connected" && row.id === app.id)}
      {@const url = safeExternalUrl(app.url ?? app.origin)}
      <li>
        <div class="head">
          <strong>{app.title}</strong>
          <span class="pill" data-tone={app.blocked ? "danger" : "ok"}>{app.blocked ? "blocked" : "enabled"}</span>
          <span class="pill" data-tone="neutral">{app.renderer}</span>
        </div>
        <code class="mono">{app.id}</code>
        {#if app.description}<p class="hint">{app.description}</p>{/if}
        <code class="mono">{app.url ?? app.origin}</code>
        {#if app.reason}<p class="hint">{app.reason}</p>{/if}
        <div class="actions">
          {#if app.renderer === "remote" && url && !app.blocked}
            <a class="link" href={url} target="_blank" rel="noopener noreferrer">Open</a>
          {/if}
          {#if card}<button type="button" onclick={() => onDetails(card)}>Details</button>{/if}
          {#if registry.configurable}
            <button type="button" class="danger" disabled={busy} onclick={() => ask(app)}>
              {pending === app.id ? "Confirm disable" : "Disable"}
            </button>
            {#if pending === app.id}
              <button type="button" disabled={busy} onclick={() => { pending = null; }}>Keep enabled</button>
            {/if}
          {/if}
        </div>
        {#if pending === app.id}
          <p class="hint">Disabling removes {app.id} from this host. The remote app keeps running.</p>
        {/if}
      </li>
    {/each}
  </ul>
</section>

<style>
  .registered { margin-top: 1.25rem; display: grid; gap: 0.5rem; }
  h3 { margin: 0; font-size: 0.9375rem; }
  .hint { margin: 0; font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .list { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.5rem; }
  .list li { display: grid; gap: 0.25rem; padding: 0.625rem; border: 1px solid var(--border); border-radius: 0.625rem; background: var(--panel-solid); min-width: 0; }
  .head { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; }
  .mono { font-size: 0.75rem; color: var(--muted); overflow-wrap: anywhere; }
  .actions { display: flex; gap: 0.375rem; flex-wrap: wrap; }
  .actions button, .link { min-height: var(--ui-control-height); font-size: 0.8125rem; }
  .link { display: inline-flex; align-items: center; padding: 0 0.75rem; border: 1px solid var(--border); border-radius: 0.5rem; background: var(--panel); color: var(--text); text-decoration: none; }
  .danger { border-color: var(--danger); color: var(--danger); }
  .pill { display: inline-block; padding: 0.125rem 0.5rem; border: 1px solid var(--border); border-radius: 999px; font-size: 0.75rem; color: var(--muted); }
  .pill[data-tone="ok"] { color: var(--ok); background: var(--ok-bg); border-color: var(--ok); }
  .pill[data-tone="danger"] { color: var(--danger); background: var(--danger-bg); border-color: var(--danger); }
</style>
