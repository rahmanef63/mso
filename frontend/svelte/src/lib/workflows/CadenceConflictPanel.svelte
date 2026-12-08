<script lang="ts">
  // Recovery panel for a cadence edit that lost a revision race. Reloading is separate from saving
  // on purpose: the other editor's change must be shown before the user decides to replace it.
  let { notice, serverCadence, cadenceChanged, busy, focusTarget, onReload, onSave, onCancel }: {
    notice: string; serverCadence: string | null; cadenceChanged: boolean; busy: boolean;
    focusTarget: "reload" | "save" | null;
    onReload: () => void; onSave: () => void; onCancel: () => void;
  } = $props();

  let reloadButton = $state<HTMLButtonElement>(), saveButton = $state<HTMLButtonElement>();
  $effect(() => {
    if (focusTarget === "reload") reloadButton?.focus();
    else if (focusTarget === "save") saveButton?.focus();
  });
</script>

<p class="feedback error" role="alert">{notice}</p>
{#if serverCadence !== null}
  <p class="server-cadence">
    {cadenceChanged ? "Another editor saved a different cadence:" : "The saved cadence is unchanged:"}
    <strong>{serverCadence}</strong>
  </p>
  {#if cadenceChanged}<p class="warn">Saving your values will replace the cadence shown above.</p>{/if}
  <div class="cadence-actions">
    <button type="button" class="primary" bind:this={saveButton} disabled={busy} onclick={onSave}>Save my values</button>
    <button type="button" disabled={busy} onclick={onCancel}>Cancel</button>
  </div>
{:else}
  <div class="cadence-actions">
    <button type="button" class="primary" bind:this={reloadButton} disabled={busy} onclick={onReload}>Reload latest cadence</button>
    <button type="button" disabled={busy} onclick={onCancel}>Cancel</button>
  </div>
{/if}

<style>
  .server-cadence { margin: 0.35rem 0; }
  .warn { margin: 0 0 0.35rem; color: var(--muted); }
  .cadence-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
