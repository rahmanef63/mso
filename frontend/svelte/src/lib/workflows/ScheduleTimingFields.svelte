<script lang="ts">
  import type { ScheduleTiming } from "./task-schedule.ts";

  // Cadence fields shared by "New schedule" and the saved-row editor so both write the exact same
  // config shape.
  let { kind = $bindable(), dateTime = $bindable(), time = $bindable(), minutes = $bindable(), timezone = $bindable(), deviceTimezone, disabled = false }: {
    kind: ScheduleTiming["kind"]; dateTime: string; time: string; minutes: number; timezone: string;
    deviceTimezone: string; disabled?: boolean;
  } = $props();
</script>

<label>Frequency
  <select bind:value={kind} {disabled} aria-label="Frequency">
    <option value="daily">Every day</option><option value="once">Once</option><option value="interval">At regular intervals</option>
  </select>
</label>
{#if kind === "once"}
  <label>Date and time ({deviceTimezone}) <input type="datetime-local" bind:value={dateTime} required {disabled} /></label>
{:else if kind === "daily"}
  <div class="schedule-time">
  <label>Time of day <input type="time" bind:value={time} required {disabled} /></label>
  <label>Time zone <input bind:value={timezone} required placeholder="Asia/Jakarta" {disabled} /></label>
  </div>
{:else}
  <label>Minutes between runs <input type="number" bind:value={minutes} min="1" max="10080" required {disabled} /></label>
{/if}

<style>
  .schedule-time { display: grid; grid-template-columns: repeat(auto-fit,minmax(min(100%, 7.5rem),1fr)); gap: 0.5rem; }
  .schedule-time input[type="time"] { padding-inline: 0.4rem; }
  label { display: grid; gap: 0.45rem; min-width: 0; font-size: 0.875rem; }
  input, select { min-width: 0; width: 100%; }
</style>
