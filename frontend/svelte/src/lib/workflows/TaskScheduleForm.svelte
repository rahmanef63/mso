<script lang="ts">
  import { buildScheduledWorkflow, scheduleConfigFor, scheduleLabel, type ScheduleTiming } from "./task-schedule.ts";
  import ScheduleTimingFields from "./ScheduleTimingFields.svelte";
  import type { WorkflowGraphDetail, WorkflowGraphDraft } from "./workflow-types.ts";

  type Agent = { id: string; title: string; kind: string };
  let { graphs, agents, canUseAgents, busy, onCreate }: {
    graphs: WorkflowGraphDetail[]; agents: Agent[]; canUseAgents: boolean; busy: boolean;
    onCreate: (draft: WorkflowGraphDraft) => Promise<boolean>;
  } = $props();

  let name = $state(""), kind = $state<ScheduleTiming["kind"]>("daily");
  let dateTime = $state(""), time = $state("08:00"), minutes = $state(60);
  const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let timezone = $state(deviceTimezone);
  let action = $state<"workflow" | "agents">("workflow"), workflowId = $state("");
  let firstId = $state(""), firstObjective = $state(""), nextId = $state(""), nextObjective = $state("");
  let shareResult = $state(false), saveReport = $state(false), error = $state("");
  const timing = $derived<ScheduleTiming>(kind === "once" ? { kind, dateTime } :
    kind === "daily" ? { kind, time, timezone } : { kind, minutes });
  const cadence = $derived.by(() => {
    try { return scheduleLabel(scheduleConfigFor(timing, Date.now())); }
    catch { return ""; }
  });
  const target = $derived(action === "workflow" ? graphs.find(g => g.id === workflowId)?.name :
    [firstId, nextId].filter(Boolean).map(id => agents.find(a => a.id === id)?.title).join(" then "));

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    error = "";
    try {
      const draft = buildScheduledWorkflow(name, timing, action === "workflow" ? { kind: "workflow", workflowId } : {
        kind: "agents", first: { seatId: firstId, objective: firstObjective },
        next: nextId ? { seatId: nextId, objective: nextObjective } : undefined, shareResult, saveReport,
      });
      if (await onCreate(draft)) name = "";
    } catch (cause) { error = cause instanceof Error ? cause.message : "Schedule could not be created."; }
  }
</script>

<form onsubmit={submit} class="schedule-form">
  <label>Schedule name <input bind:value={name} disabled={busy} required maxlength={160} /></label>
  <fieldset>
    <legend>When</legend>
    <ScheduleTimingFields bind:kind bind:dateTime bind:time bind:minutes bind:timezone {deviceTimezone} disabled={busy} />
  </fieldset>
  <fieldset disabled={busy}>
    <legend>What to run</legend>
    <label>Action
      <select bind:value={action}>
        <option value="workflow">Run a saved workflow</option>
        {#if canUseAgents}<option value="agents">Ask agents to work in order</option>{/if}
      </select>
    </label>
    {#if action === "workflow"}
      <label>Workflow
        <select aria-label="Workflow" bind:value={workflowId} required>
          <option value="">Choose a workflow</option>
          {#each graphs as graph (graph.id)}<option value={graph.id}>{graph.name}</option>{/each}
        </select>
      </label>
      {#if !graphs.length}<p>Create a workflow in Workflows to schedule it here.</p>{/if}
    {:else}
      <label>First agent
        <select bind:value={firstId} required>
          <option value="">Choose an agent</option>
          {#each agents as agent (agent.id)}<option value={agent.id}>{agent.title} ({agent.kind})</option>{/each}
        </select>
      </label>
      {#if !agents.length}<p>Assign an active local or A2A agent in Organization first.</p>{/if}
      <label>First objective <textarea bind:value={firstObjective} rows="2" required maxlength={8192}></textarea></label>
      <label>After the first agent finishes
        <select bind:value={nextId}>
          <option value="">Finish the task</option>
          {#each agents as agent (agent.id)}<option value={agent.id}>{agent.title} ({agent.kind})</option>{/each}
        </select>
      </label>
      {#if nextId}
        <label>Next objective <textarea bind:value={nextObjective} rows="2" required maxlength={8192}></textarea></label>
        <label class="check"><input type="checkbox" bind:checked={shareResult} /> Share the first result with the next agent</label>
      {/if}
      <label class="check"><input type="checkbox" bind:checked={saveReport} /> Save the final result in Explorer</label>
    {/if}
  </fieldset>
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if target && cadence}
    <p class="review" role="status">
      <strong>{target}</strong>
      {cadence}{kind === "once" ? ` (${deviceTimezone})` : ""}
      {#if action === "agents" && saveReport}<span>Save the final result in Explorer</span>{/if}
    </p>
  {/if}
  <button type="submit" class="primary" disabled={busy}>Save and activate</button>
</form>

<style>
  .schedule-form, fieldset, label { display: grid; gap: 0.45rem; min-width: 0; }
  .schedule-form { gap: var(--feature-gap, 0.85rem); }
  fieldset {
    margin: 0;
    border: 1px solid var(--border);
    border-radius: var(--feature-panel-radius, 0.6rem);
    padding: var(--feature-gap, 0.85rem);
  }
  legend { padding-inline: 0.25rem; font-weight: 600; }
  label { font-size: 0.875rem; }
  .check { display: flex; min-height: var(--ui-control-height); align-items: center; gap: 0.5rem; }
  input, select, textarea { width: 100%; min-width: 0; }
  @container schedules (min-width: 36rem) {
    .schedule-form { grid-template-columns: repeat(2, minmax(0, 1fr)); align-items: start; }
    .schedule-form > :not(fieldset) { grid-column: 1 / -1; }
  }
  .check input { width: auto; flex: none; }
  button { justify-self: start; }
  .review { display: grid; padding: var(--feature-gap); gap: 0.25rem; background: var(--feature-panel); border-radius: var(--feature-panel-radius); }
  .review strong { color: var(--text); }
  @container schedules (max-width: 26rem) { button { justify-self: stretch; } }
  p { color: var(--muted); margin: 0; }
</style>
