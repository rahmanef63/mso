<script lang="ts">
  import { CATALOG_CATEGORIES } from "./catalog-model.ts";
  import { catalogAppStatus, type StoreApp } from "./store-app-model.ts";
  import CatalogDialog from "./CatalogDialog.svelte";

  let { card, configurable, busy, error, action, href, onClose, onAction, onDisable, onManage }: {
    card: StoreApp;
    configurable: boolean;
    busy: boolean;
    error: string | null;
    action?: string;
    href?: string;
    onClose: () => void;
    onAction: () => void;
    onDisable: (id: string) => Promise<boolean>;
    onManage?: () => void;
  } = $props();

  let pendingDisable = $state(false);
  let disableButton = $state<HTMLButtonElement>();
  const registered = $derived(card.registered);
  const app = $derived(card.managed);
  const status = $derived(catalogAppStatus(card));
  const category = $derived(CATALOG_CATEGORIES.find((option) => option.id === card.category)?.label);
</script>

<CatalogDialog title={card.title} {onClose}>
  <p>{card.summary}</p>
  <dl>
    <div><dt>Type</dt><dd>{card.kindLabel}</dd></div>
    <div><dt>Category</dt><dd>{category}</dd></div>
    {#if status}<div><dt>Status</dt><dd>{status}</dd></div>{/if}
    {#if app?.version}<div><dt>Installed version</dt><dd>{app.version}</dd></div>{/if}
    {#if registered}<div><dt>Address</dt><dd><code>{registered.url ?? registered.origin}</code></dd></div>{/if}
    {#if card.manifest}
      <div><dt>Manifest version</dt><dd>{card.manifest.version}</dd></div>
      <div><dt>Publisher</dt><dd>{card.manifest.publisher} (self-declared)</dd></div>
    {/if}
  </dl>
  {#if app?.diagnostic}<p class="hint">{app.diagnostic}</p>{/if}
  {#if registered?.reason}<p class="hint">{registered.reason}</p>{/if}
  {#if card.kind === "managed" && !app}<p class="hint">Host status is unavailable. Refresh the Store before trying to manage this app.</p>{/if}
  {#if card.kind === "connected" && !registered && card.manifest}
    <p class="hint">This template connects to a running instance using an address you supply.</p>
  {/if}
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  <div class="actions">
    {#if action && href}
      <a href={href} target="_blank" rel="noopener noreferrer">{action} in a new tab</a>
    {:else if action}
      <button type="button" class="primary" disabled={busy} onclick={onAction}>{action}</button>
    {/if}
    {#if onManage}
      <button type="button" onclick={onManage}>Manage app</button>
    {/if}
    {#if registered && configurable}
      <button type="button" bind:this={disableButton} aria-expanded={pendingDisable}
        disabled={busy} onclick={() => { pendingDisable = !pendingDisable; }}>Disconnect</button>
    {/if}
  </div>
  {#if pendingDisable && registered}
    <p>Disconnect {registered.title} from this workspace? The app keeps running at its registered address.</p>
    <div class="actions">
      <button type="button" class="danger" disabled={busy} onclick={() => void onDisable(registered.id)}>
        {busy ? "Disconnecting..." : "Confirm disconnect"}
      </button>
      <button type="button" disabled={busy} onclick={() => { pendingDisable = false; disableButton?.focus(); }}>Cancel</button>
    </div>
  {/if}
</CatalogDialog>

<style>
  .hint, dt { color: var(--muted); }
  a { display: inline-flex; align-items: center; color: var(--text); min-height: var(--ui-control-height); }
  a { transition: background-color var(--dur-fast) var(--ease-standard); }
  a:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
