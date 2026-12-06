<script lang="ts">
  import { onMount } from "svelte";
  import TaskScheduleForm from "./TaskScheduleForm.svelte";
  import { scheduleLabel } from "./task-schedule.ts";
  import { createWorkflowGraphApi, readWorkflowGraphDetails } from "./workflow-studio-api.ts";
  import { changeScheduleApi, readScheduleAgents, type ScheduleAgentChoice } from "./task-workspace-api.ts";
  import type { WorkflowGraphDetail, WorkflowGraphDraft } from "./workflow-types.ts";

  let { role }: { role?: string } = $props();
  let graphs = $state<WorkflowGraphDetail[]>([]), agents = $state<ScheduleAgentChoice[]>([]);
  let error = $state(""), notice = $state(""), agentError = $state(""), loading = $state(true), busy = $state(false);
  const lifecycle = new AbortController();
  let schedules = $derived(graphs.flatMap(graph => graph.nodes.filter(node => node.type === "schedule").map(node => ({ graph, node }))));
  let choices = $derived(graphs.filter(graph => graph.status !== "archived" && graph.nodes.some(node => node.type === "manual" && !node.disabled)));

  async function refresh() {
    loading = true;
    error = "";
    try { graphs = await readWorkflowGraphDetails(lifecycle.signal); }
    catch (cause) { if (!lifecycle.signal.aborted) error = message(cause); }
    finally { loading = false; }
    if (role === "owner") {
      try { agents = await readScheduleAgents(lifecycle.signal); agentError = ""; }
      catch (cause) { if (!lifecycle.signal.aborted) agentError = message(cause); }
    }
  }

  function message(cause: unknown) { return cause instanceof Error ? cause.message : "Task Scheduler is unavailable."; }

  async function save(getGraph: () => Promise<WorkflowGraphDetail>, success: string) {
    if (busy) return false;
    busy = true;
    error = ""; notice = "";
    try {
      const saved = await getGraph();
      graphs = [saved, ...graphs.filter(graph => graph.id !== saved.id)];
      notice = success;
      return true;
    } catch (cause) {
      if (!lifecycle.signal.aborted) error = message(cause);
      return false;
    } finally { busy = false; }
  }

  function toggle(graph: WorkflowGraphDetail, nodeId: string, disabled: boolean) {
    return save(() => changeScheduleApi(graph, nodeId, disabled, lifecycle.signal),
      disabled ? "Schedule paused." : "Schedule resumed.");
  }

  onMount(() => { void refresh(); return () => lifecycle.abort(); });
</script>

<section class="task-scheduler" aria-label="Task Scheduler">
  <header class="feature-header">
    <h2>Task Scheduler</h2>
    <button type="button" disabled={loading || busy} onclick={() => void refresh()}>Refresh</button>
  </header>
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if notice}<p class="feedback success" role="status">{notice}</p>{/if}
  <div class="schedule-content" aria-busy={loading}>
    <section aria-label="Saved schedules">
      <h3>Saved schedules</h3>
      {#if loading}<p role="status">Loading schedules…</p>
      {:else if !schedules.length}<p>No saved schedules.</p>
      {:else}
        <ul>
          {#each schedules as { graph, node } (`${graph.id}:${node.id}`)}
            <li>
              <div>
                <strong>{graph.name}{graph.nodes.filter(item => item.type === "schedule").length > 1 ? ` · ${node.name}` : ""}</strong>
                <p>{scheduleLabel(node.config, graph.metadata.timezone)}</p>
                <small>{graph.status === "active" ? node.disabled ? "Paused" : "Enabled" : graph.status}</small>
              </div>
              {#if graph.status === "active"}
                <button type="button" disabled={busy || loading} onclick={() => void toggle(graph, node.id, !node.disabled)}>
                  {node.disabled ? "Resume" : "Pause"}
                </button>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
    <section aria-label="New schedule">
      <h3>New schedule</h3>
      {#if agentError}<p class="feedback error" role="alert">Agents could not be loaded. {agentError}</p>{/if}
      <TaskScheduleForm graphs={choices} {agents} canUseAgents={role === "owner"} busy={busy || loading}
        onCreate={(draft) => save(() => createWorkflowGraphApi(draft, lifecycle.signal), "Schedule activated.")} />
    </section>
  </div>
</section>

<style>
  .task-scheduler { height: 100%; display: flex; flex-direction: column; min-height: 0; }
  .schedule-content { padding: 1rem; min-height: 0; overflow: auto; display: grid; align-content: start; gap: 1.5rem; }
  h3 { margin: 0 0 0.65rem; }
  ul { list-style: none; padding: 0; margin: 0; display: grid; gap: 0.5rem; max-width: 38rem; }
  li { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; border: 1px solid var(--border); border-radius: 0.6rem; padding: 0.75rem; }
  li div { min-width: 0; overflow-wrap: anywhere; }
  p, small { color: var(--muted); }
  li p { margin: 0.25rem 0; }
  .task-scheduler > .feedback { margin: 0.75rem 1rem 0; }
</style>
