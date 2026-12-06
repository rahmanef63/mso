<script lang="ts">
  import { buildScheduledWorkflow, type ScheduleTiming } from "./task-schedule.ts";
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

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    error = "";
    try {
      const timing: ScheduleTiming = kind === "once" ? { kind, dateTime } :
        kind === "daily" ? { kind, time, timezone } : { kind, minutes };
      const draft = buildScheduledWorkflow(name, timing, action === "workflow" ? { kind: "workflow", workflowId } : {
        kind: "agents", first: { seatId: firstId, objective: firstObjective },
        next: nextId ? { seatId: nextId, objective: nextObjective } : undefined, shareResult, saveReport,
      });
      if (await onCreate(draft)) name = "";
    } catch (cause) { error = cause instanceof Error ? cause.message : "Schedule could not be created."; }
  }
</script>

<form onsubmit={submit} class="schedule-form">
  <label>Schedule name <input bind:value={name} required maxlength={160} /></label>
  <fieldset>
    <legend>When</legend>
    <label>Frequency
      <select bind:value={kind}>
        <option value="daily">Every day</option><option value="once">Once</option><option value="interval">At regular intervals</option>
      </select>
    </label>
    {#if kind === "once"}
      <label>Date and time ({deviceTimezone}) <input type="datetime-local" bind:value={dateTime} required /></label>
    {:else if kind === "daily"}
      <label>Time of day <input type="time" bind:value={time} required /></label>
      <label>Time zone <input bind:value={timezone} required placeholder="Asia/Jakarta" /></label>
    {:else}
      <label>Minutes between runs <input type="number" bind:value={minutes} min="1" max="10080" required /></label>
    {/if}
  </fieldset>
  <fieldset>
    <legend>Then</legend>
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
  <button type="submit" class="primary" disabled={busy}>Save and activate</button>
</form>

<style>
  .schedule-form, fieldset, label { display: grid; gap: 0.45rem; min-width: 0; }
  .schedule-form { gap: 0.85rem; max-width: 38rem; }
  fieldset { margin: 0; border: 1px solid var(--border); border-radius: 0.6rem; padding: 0.85rem; }
  legend { padding-inline: 0.25rem; font-weight: 600; }
  label { font-size: 0.875rem; }
  .check { display: flex; align-items: center; gap: 0.5rem; }
  input, select, textarea { width: 100%; min-width: 0; }
  .check input { width: auto; flex: none; }
  button { justify-self: start; }
  p { color: var(--muted); margin: 0; }
</style>
