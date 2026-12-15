<script lang="ts">
  import { safeExternalUrl, type CatalogCard } from "./catalog-model.ts";
  import type { ShellAppRegistryRow } from "./catalog-registry-api.ts";
  import CatalogDialog from "./CatalogDialog.svelte";

  let { card, registered, configurable, busy, onClose, onDisable }: {
    card: CatalogCard | null;
    registered: ShellAppRegistryRow | null;
    configurable: boolean;
    busy: boolean;
    onClose: () => void;
    onDisable: (id: string) => void;
  } = $props();

  let pendingDisable = $state(false);
  let disableButton = $state<HTMLButtonElement>();

  function close() {
    pendingDisable = false;
    onClose();
  }
</script>

{#if card}
  {@const openUrl = safeExternalUrl(registered?.url ?? registered?.origin ?? card.launchUrl)}
  <CatalogDialog title={card.title} onClose={close}>
    <p>{card.summary}</p>
    <dl>
      <div><dt>Catalog ID</dt><dd><code>{card.id}</code></dd></div>
      <div><dt>Category</dt><dd>{card.category}</dd></div>
      <div><dt>Source</dt><dd>{card.meta}</dd></div>
      <div><dt>Type</dt><dd>{card.kindLabel}</dd></div>
    </dl>
    {#if card.kind === "managed"}
      <p>Use Managed Apps to install, start or restart {card.title} on this host.</p>
    {:else if registered}
      <h4>{registered.blocked ? "Connection blocked" : "Connected on this host"}</h4>
      <dl>
        <div><dt>Renderer</dt><dd>{registered.renderer}</dd></div>
        <div><dt>Origin</dt><dd><code>{registered.origin}</code></dd></div>
        {#if registered.manifest}
          <div><dt>Manifest</dt><dd>{registered.manifest.id} v{registered.manifest.version}</dd></div>
          <div><dt>Publisher</dt><dd>{registered.manifest.publisher} (self-declared)</dd></div>
        {/if}
      </dl>
      {#if registered.reason}<p>{registered.reason}</p>{/if}
      {#if !configurable}<p>Deployment settings control this app list.</p>{/if}
      <div class="actions">
        {#if openUrl && !registered.blocked}
          <a href={openUrl} target="_blank" rel="noopener noreferrer">Open {card.title}</a>
        {/if}
        {#if configurable}
          <button type="button" bind:this={disableButton} aria-expanded={pendingDisable}
            disabled={busy} onclick={() => { pendingDisable = !pendingDisable; }}>Disable app</button>
        {/if}
      </div>
      {#if pendingDisable}
        <p role="alert">Remove {registered.id} from this host's registry? The remote app keeps running.</p>
        <div class="actions">
          <button type="button" class="danger" disabled={busy} onclick={() => { pendingDisable = false; onDisable(registered.id); }}>Confirm disable</button>
          <button type="button" disabled={busy} onclick={() => { pendingDisable = false; disableButton?.focus(); }}>Keep enabled</button>
        </div>
      {/if}
    {:else if openUrl}
      <a href={openUrl} target="_blank" rel="noopener noreferrer">Open {card.title}</a>
    {:else}
      <p>{configurable ? "Use Add app to register the address of your running instance." : "This app has no registered address on this host."}</p>
    {/if}
  </CatalogDialog>
{/if}

<style>
  a { display: inline-flex; align-items: center; color: var(--text); min-height: var(--ui-control-height); }
</style>
