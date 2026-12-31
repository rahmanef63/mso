<script lang="ts">
  import ScheduleTimingFields from "./ScheduleTimingFields.svelte";
  import CadenceConflictPanel from "./CadenceConflictPanel.svelte";
  import type { ScheduleTiming } from "./task-schedule.ts";

  // The inline cadence editor for one saved schedule. Split out so the row list stays readable and
  // the two save paths (plain, and the deliberate reload-then-save on a conflict) live together.
  let {
    kind = $bindable(), dateTime = $bindable(), time = $bindable(), minutes = $bindable(), timezone = $bindable(),
    deviceTimezone, busy, editError, conflict, notice, serverCadence, cadenceChanged, focusTarget, onSubmit, onReload, onSave, onCancel,
  }: {
    kind: ScheduleTiming["kind"]; dateTime: string; time: string; minutes: number; timezone: string; deviceTimezone: string;
    busy: boolean; editError: string; conflict: boolean; notice: string;
    serverCadence: string | null; cadenceChanged: boolean; focusTarget: "reload" | "save" | null;
    onSubmit: () => void; onReload: () => void; onSave: () => void; onCancel: () => void;
  } = $props();
</script>

<form class="cadence-form" onsubmit={(event) => { event.preventDefault(); onSubmit(); }}>
  <fieldset>
    <legend>When this runs</legend>
    <ScheduleTimingFields bind:kind bind:dateTime bind:time bind:minutes bind:timezone {deviceTimezone} disabled={busy} />
  </fieldset>
  {#if editError}<p class="feedback error" role="alert">{editError}</p>{/if}
  {#if conflict}
    <CadenceConflictPanel {notice} {serverCadence} {cadenceChanged} {busy} {focusTarget} {onReload} {onSave} {onCancel} />
  {:else}
    <div class="cadence-actions">
      <button type="submit" class="primary" disabled={busy}>Save cadence</button>
      <button type="button" disabled={busy} onclick={onCancel}>Cancel</button>
    </div>
  {/if}
</form>

<style>
  .cadence-form { display: grid; gap: 0.75rem; }
  .cadence-form fieldset { margin: 0; border: 1px solid var(--border); border-radius: var(--feature-panel-radius); padding: 0.85rem; display: grid; gap: 0.65rem; }
  .cadence-form legend { padding-inline: 0.25rem; font-weight: 600; }
  .cadence-actions { display: flex; flex-wrap: wrap; gap: 0.5rem; }
</style>
