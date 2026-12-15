<script lang="ts">
  // The saved-schedule row header: identity, cadence, state, next-run preview and the row actions.
  // Split out of the scheduler so the list, the editor and the conflict panel each stay small.
  let {
    name, cadence, state, nextRun, active, editable, disabled, editing, busy, loading, onToggle, onEdit,
  }: {
    name: string; cadence: string; state: string; nextRun: string;
    active: boolean; editable: boolean; disabled: boolean; editing: boolean; busy: boolean; loading: boolean;
    onToggle: () => void; onEdit: () => void;
  } = $props();
</script>

<div class="schedule-row-main">
  <div>
    <strong>{name}</strong>
    <p>{cadence}</p>
    <small>{state}</small>
    <p class="next-run">{nextRun}</p>
  </div>
  <div class="schedule-actions">
    {#if active}
      <button type="button" disabled={busy || loading} onclick={onToggle}>{disabled ? "Resume" : "Pause"}</button>
      {#if editable}
        <button type="button" disabled={busy || loading} onclick={onEdit}>{editing ? "Close editor" : "Edit cadence"}</button>
      {:else}
        <small class="manual-cadence">Cadence edited elsewhere</small>
      {/if}
    {:else}
      <small class="manual-cadence">Only active schedules can be paused or edited</small>
    {/if}
  </div>
</div>

<style>
  .schedule-row-main { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 0.75rem; }
  .schedule-row-main > div:first-child { min-width: 0; overflow-wrap: anywhere; }
  .schedule-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 0.4rem; }
  p, small { color: var(--muted); }
  p { margin: 0.25rem 0; }
  .next-run { font-size: 0.8125rem; }
  .manual-cadence { font-size: 0.75rem; }
  @container schedules (width < 30rem) {
    .schedule-row-main { grid-template-columns: minmax(0, 1fr); }
    .schedule-actions { justify-content: flex-start; }
  }
</style>
