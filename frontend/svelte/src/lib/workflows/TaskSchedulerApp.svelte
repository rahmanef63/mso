<script lang="ts">
  import { onMount } from "svelte";
  import { ApiError } from "../host-api.ts";
  import TaskScheduleForm from "./TaskScheduleForm.svelte";
  import ScheduleCadenceEditor from "./ScheduleCadenceEditor.svelte";
  import ScheduleRowHeader from "./ScheduleRowHeader.svelte";
  import { isEditableCadence, nextRunText, scheduleConfigFor, scheduleLabel, timingFromConfig, type ScheduleTiming } from "./task-schedule.ts";
  import { createWorkflowGraphApi, readWorkflowGraphDetails } from "./workflow-studio-api.ts";
  import {
    changeScheduleApi, changeScheduleCadenceApi, readScheduleAgents, readScheduleNextRuns, type ScheduleAgentChoice,
  } from "./task-workspace-api.ts";
  import type { WorkflowGraphDetail, WorkflowGraphDraft } from "./workflow-types.ts";

  let { role }: { role?: string } = $props();
  let graphs = $state<WorkflowGraphDetail[]>([]), agents = $state<ScheduleAgentChoice[]>([]);
  let nextRuns = $state<Record<string, Record<string, string | null>>>({});
  let error = $state(""), notice = $state(""), agentError = $state(""), loading = $state(true), busy = $state(false);
  let previewFailed = $state(false);
  const lifecycle = new AbortController();
  let schedules = $derived(graphs.flatMap(graph => graph.nodes.filter(node => node.type === "schedule").map(node => ({ graph, node }))));
  let choices = $derived(graphs.filter(graph => graph.status !== "archived" && graph.nodes.some(node => node.type === "manual" && !node.disabled)));
  const deviceTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

  let editing = $state<string | null>(null);
  let editKind = $state<ScheduleTiming["kind"]>("daily"), editDateTime = $state(""), editTime = $state("08:00");
  let editMinutes = $state(60), editTimezone = $state(deviceTimezone), editError = $state("");
  // A revision mismatch is not a validation error, and the newer revision is not always unrelated:
  // another editor may have changed this very schedule. So recovery is two deliberate steps, never
  // reload-and-save in one click: reload to read the server's cadence, then an explicit save that
  // the user chose while looking at what it replaces. The typed values are preserved throughout.
  let editConflict = $state(false), conflictNotice = $state("");
  let serverCadence = $state<string | null>(null), cadenceChanged = $state(false);
  let conflictFocus = $state<"reload" | "save" | null>(null);
  let editBaseline = $state("");

  /** Returns false when the graph list could not be read, so callers never treat stale rows as fresh. */
  async function refresh(): Promise<boolean> {
    loading = true;
    error = "";
    let loaded = true;
    try { graphs = await readWorkflowGraphDetails(lifecycle.signal); }
    catch (cause) { if (!lifecycle.signal.aborted) { error = message(cause); loaded = false; } }
    try {
      if (role === "owner") {
        try { agents = await readScheduleAgents(lifecycle.signal); agentError = ""; }
        catch (cause) { if (!lifecycle.signal.aborted) agentError = message(cause); }
      }
      await refreshNextRuns();
    } finally { loading = false; }
    return loaded;
  }

  async function refreshNextRuns() {
    try { nextRuns = await readScheduleNextRuns(lifecycle.signal); previewFailed = false; }
    catch { if (!lifecycle.signal.aborted) { nextRuns = {}; previewFailed = true; } }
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
      await refreshNextRuns();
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

  function beginEdit(graph: WorkflowGraphDetail, nodeId: string, config: Record<string, unknown>) {
    const timing = timingFromConfig(config);
    if (!timing) return;
    editing = `${graph.id}:${nodeId}`;
    editError = ""; editConflict = false; conflictNotice = ""; serverCadence = null; cadenceChanged = false;
    editBaseline = JSON.stringify(config);
    editKind = timing.kind;
    if (timing.kind === "once") editDateTime = timing.dateTime;
    else if (timing.kind === "daily") { editTime = timing.time; editTimezone = timing.timezone; }
    else editMinutes = timing.minutes;
  }

  async function saveCadence(graph: WorkflowGraphDetail, nodeId: string) {
    if (editing === null || busy) return;
    editError = ""; editConflict = false;
    let config: Record<string, unknown>;
    try {
      const timing: ScheduleTiming = editKind === "once" ? { kind: editKind, dateTime: editDateTime }
        : editKind === "daily" ? { kind: editKind, time: editTime, timezone: editTimezone }
        : { kind: editKind, minutes: editMinutes };
      config = scheduleConfigFor(timing, Date.now());
    } catch (cause) { editError = message(cause); return; }
    busy = true; error = ""; notice = "";
    try {
      const saved = await changeScheduleCadenceApi(graph, nodeId, config, lifecycle.signal);
      graphs = [saved, ...graphs.filter(row => row.id !== saved.id)];
      notice = "Schedule cadence updated.";
      editing = null;
      await refreshNextRuns();
    } catch (cause) {
      if (lifecycle.signal.aborted) return;
      // Only a stale revision is recoverable in place; a rejected config or a missing schedule
      // stays a plain error so the user does not retry into the same failure.
      if (cause instanceof ApiError && cause.status === 409) {
        editError = "";
        conflictNotice = "This schedule changed on the server after you opened the editor. Your values are kept.";
        editConflict = true;
        // A second conflict after a reload drops back to this same review step, never a silent save.
        serverCadence = null; cadenceChanged = false;
      } else editError = message(cause);
    } finally { busy = false; }
    if (editConflict) conflictFocus = "reload";
  }

  /** Read the newer revision and show its cadence. Deliberately does not save. */
  async function reloadCadence(graphId: string, nodeId: string) {
    if (busy) return;
    busy = true; conflictFocus = null;
    try {
      // A failed read must not fall through to the stale rows and be reported as a fresh cadence.
      if (!(await refresh())) {
        conflictNotice = "Could not read the newer revision. Your values are kept; reload again to retry.";
        serverCadence = null; cadenceChanged = false;
        conflictFocus = "reload";
        return;
      }
      const fresh = graphs.find(row => row.id === graphId);
      const node = fresh?.nodes.find(item => item.id === nodeId);
      if (!fresh || !node || node.type !== "schedule") {
        editing = null; editConflict = false;
        error = "That schedule was deleted by someone else. Your unsaved values were discarded with the editor.";
        return;
      }
      serverCadence = scheduleLabel(node.config, fresh.metadata.timezone);
      cadenceChanged = JSON.stringify(node.config) !== editBaseline;
      conflictNotice = cadenceChanged
        ? "This schedule changed on the server. Review the newer cadence before saving."
        : "The graph changed elsewhere; this schedule's cadence is still the one you opened.";
      conflictFocus = "save";
    } catch (cause) {
      conflictNotice = `${message(cause)} Reload again to retry.`;
      conflictFocus = "reload";
    } finally { busy = false; }
  }

  async function saveAfterReload(graphId: string, nodeId: string) {
    const fresh = graphs.find(row => row.id === graphId);
    if (!fresh) { editing = null; editConflict = false; error = "That schedule was deleted by someone else. The editor was closed."; return; }
    await saveCadence(fresh, nodeId);
  }

  onMount(() => { void refresh(); return () => lifecycle.abort(); });
</script>

<section class="task-scheduler" aria-label="Task Scheduler">
  <header class="feature-header">
    <h2>Task Scheduler</h2>
    {#if !loading && !error && !schedules.length}<span>No saved schedules.</span>{/if}
    <button type="button" disabled={loading || busy} onclick={() => void refresh()}>Refresh</button>
  </header>
  {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
  {#if notice}<p class="feedback success" role="status">{notice}</p>{/if}
  <div class="schedule-content" aria-busy={loading}>
    {#if loading || schedules.length}
    <section aria-label="Saved schedules">
      <h3>Saved schedules</h3>
      {#if loading && !schedules.length}<p role="status">Loading schedules…</p>
      {:else}
        <ul>
          {#each schedules as { graph, node } (`${graph.id}:${node.id}`)}
            {@const editable = isEditableCadence(node.config)}
            <li class="schedule-row">
              <ScheduleRowHeader
                name={`${graph.name}${graph.nodes.filter(item => item.type === "schedule").length > 1 ? ` · ${node.name}` : ""}`}
                cadence={scheduleLabel(node.config, graph.metadata.timezone)}
                state={graph.status === "active" ? node.disabled ? "Paused" : "Enabled" : graph.status}
                nextRun={nextRunText({ status: graph.status, disabled: node.disabled === true, previewFailed, at: nextRuns[graph.id]?.[node.id] ?? null })}
                active={graph.status === "active"} editable={editable} disabled={node.disabled === true}
                editing={editing === `${graph.id}:${node.id}`} {busy} {loading}
                onToggle={() => void toggle(graph, node.id, !node.disabled)}
                onEdit={() => editing === `${graph.id}:${node.id}` ? editing = null : beginEdit(graph, node.id, node.config)} />
              {#if editing === `${graph.id}:${node.id}`}
                <ScheduleCadenceEditor bind:kind={editKind} bind:dateTime={editDateTime} bind:time={editTime}
                  bind:minutes={editMinutes} bind:timezone={editTimezone} {deviceTimezone} {busy} {editError}
                  conflict={editConflict} notice={conflictNotice} {serverCadence} {cadenceChanged} focusTarget={conflictFocus}
                  onSubmit={() => void saveCadence(graph, node.id)}
                  onReload={() => void reloadCadence(graph.id, node.id)}
                  onSave={() => void saveAfterReload(graph.id, node.id)}
                  onCancel={() => { editing = null; editConflict = false; }} />
              {/if}
            </li>
          {/each}
        </ul>
      {/if}
    </section>
    {/if}
    <section aria-label="New schedule">
      <h3>New schedule</h3>
      {#if agentError}<p class="feedback error" role="alert">Agents could not be loaded. {agentError}</p>{/if}
      <TaskScheduleForm graphs={choices} {agents} canUseAgents={role === "owner"} busy={busy || loading}
        onCreate={(draft) => save(() => createWorkflowGraphApi(draft, lifecycle.signal), "Schedule activated.")} />
    </section>
  </div>
</section>

<style>
  .task-scheduler { container: scheduler / inline-size; overflow-wrap: anywhere; }
  .feature-header span { font-size: var(--feature-type); color: var(--muted); }
  .task-scheduler .feature-header { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .schedule-content > section:only-child { grid-column: 1 / -1; width: 100%; max-width: 45rem; justify-self: center; }
  .schedule-content {
    display: grid;
    align-items: start;
    grid-template-columns: minmax(0, 1fr);
    margin-top: var(--feature-gap, 0.75rem);
    gap: var(--feature-padding, 1rem);
  }
  .schedule-content > section {
    container: schedules / inline-size;
    padding: 0;
    background: transparent;
  }
  @container scheduler (min-width: 48rem) {
    .schedule-content { grid-template-columns: minmax(0, 1.2fr) minmax(22rem, 1fr); }
  }
  h3 { margin: 0 0 0.65rem; }
  ul { list-style: none; padding: 0; margin: 0; border-radius: var(--feature-panel-radius, 0.6rem); background: var(--feature-panel, var(--surface)); }
  .schedule-row { display: grid; gap: var(--feature-gap, 0.75rem); padding: var(--feature-padding, 0.75rem); }
  .schedule-row + .schedule-row { border-top: 1px solid var(--border); }
  .task-scheduler > .feedback { margin: var(--feature-gap, 0.75rem) 0 0; }
</style>
