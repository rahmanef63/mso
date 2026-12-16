<script lang="ts">
  import { onMount } from "svelte";
  import WorkflowRunsPanel from "./WorkflowRunsPanel.svelte";
  import LocalTaskInbox from "./LocalTaskInbox.svelte";
  import { readWorkflowRuns, type WorkflowRunSummary } from "./workflows-api.ts";
  import { readWorkflowRunDetailApi, stopWorkflowRunApi, retryWorkflowRunApi, deleteWorkflowRunApi } from "./workflow-runs-api.ts";
  import { filterRunSummaries, type RunStateFilter } from "./workflow-studio-helpers.ts";
  import type { WorkflowRunDetail } from "./workflow-types.ts";
  import { createVisibilityPoller, getWindowVisibilityContext } from "../window-visibility.ts";
  import "./WorkflowsApp.css";

  const winVisibility = getWindowVisibilityContext();

  let { role }: { role?: string } = $props();
  let windowVisible = $derived(winVisibility ? winVisibility.isWindowVisible() : true);
  let tab = $state<"runs" | "inbox">("runs");
  let runs = $state<WorkflowRunSummary[]>([]), totalRuns = $state(0), nextOffset = $state<number>();
  let selectedRun = $state<WorkflowRunDetail | null>(null), selectedId = $state("");
  let filterQuery = $state(""), stateFilter = $state<RunStateFilter>("all");
  let loading = $state(true), loadingDetail = $state(false), busy = $state(false);
  let error = $state(""), notice = $state("");
  const lifetime = new AbortController();
  let detail: AbortController | undefined;
  let listRequest: AbortController | undefined;
  let refreshing = $state(false);
  let paged = false;
  const visible = $derived(filterRunSummaries(runs, filterQuery, stateFilter));

  const describe = (cause: unknown) => cause instanceof Error ? cause.message : "Could not load tasks.";

  async function refresh(offset = 0, quiet = false) {
    if ((quiet && refreshing) || lifetime.signal.aborted) return;
    listRequest?.abort();
    const request = listRequest = new AbortController();
    refreshing = true;
    if (!quiet) error = "";
    try {
      const page = await readWorkflowRuns(request.signal, fetch, undefined, offset);
      if (request.signal.aborted) return;
      runs = offset ? [...new Map([...runs, ...page.runs].map(row => [row.id, row])).values()] : page.runs;
      nextOffset = page.nextOffset; totalRuns = page.total;
      paged = offset > 0;
    } catch (cause) { if (!request.signal.aborted && !quiet) error = describe(cause); }
    finally { if (!request.signal.aborted) { refreshing = false; loading = false; } }
  }

  async function inspect(id: string, quiet = false) {
    selectedId = id;
    if (!quiet) { selectedRun = null; loadingDetail = true; error = ""; notice = ""; }
    detail?.abort();
    const request = detail = new AbortController();
    try {
      const result = await readWorkflowRunDetailApi(id, request.signal);
      if (!request.signal.aborted) selectedRun = result;
    } catch (cause) { if (!request.signal.aborted && !quiet) error = describe(cause); }
    finally { if (!request.signal.aborted) loadingDetail = false; }
  }

  async function act(operation: "stop" | "retry" | "delete", id: string) {
    if (busy) return;
    busy = true; error = ""; notice = "";
    detail?.abort(); loadingDetail = false;
    try {
      if (operation === "delete") {
        await deleteWorkflowRunApi(id, lifetime.signal);
        selectedRun = null; selectedId = "";
      } else {
        const action = operation === "retry" ? retryWorkflowRunApi : stopWorkflowRunApi;
        selectedRun = await action(id, lifetime.signal); selectedId = selectedRun.id;
      }
      notice = operation === "delete" ? "Receipt deleted." : operation === "retry" ? "Retry started." : "Stop requested. An agent may still be finishing its current step.";
      await refresh();
    } catch (cause) { if (!lifetime.signal.aborted) error = describe(cause); }
    finally { busy = false; }
  }

  onMount(() => {
    void refresh();
    return () => { detail?.abort(); listRequest?.abort(); lifetime.abort(); };
  });

  $effect(() => {
    if (tab !== "runs" || !windowVisible) return;
    const poller = createVisibilityPoller({
      intervalMs: 4000,
      onTick: () => {
        if (busy || loadingDetail || refreshing) return;
        if (selectedRun?.state === "running" && selectedId) void inspect(selectedId, true);
        // Preserve older pages while someone is browsing them.
        if (!paged) void refresh(0, true);
      },
      isWindowVisible: () => windowVisible,
      tickOnResume: true,
    });
    poller.start();
    return () => poller.stop();
  });
</script>

<section class="task-manager" aria-label="Task Manager">
  <header class="feature-header">
    <h2>Task Manager</h2>
    {#if role === "owner"}
      <div class="wf-tabs" role="group" aria-label="Task views">
        <button type="button" aria-pressed={tab === "runs"} class:primary={tab === "runs"} onclick={() => tab = "runs"} aria-label="Workflow runs">Runs</button>
        <button type="button" aria-pressed={tab === "inbox"} class:primary={tab === "inbox"} onclick={() => tab = "inbox"}>Local inbox</button>
      </div>
    {/if}
    {#if tab === "runs"}
      <button type="button" disabled={busy || loading} onclick={() => { void refresh(); if (selectedId) void inspect(selectedId); }}>Refresh</button>
    {/if}
  </header>
  <div class="task-content">
    {#if tab === "inbox" && role === "owner"}
      <LocalTaskInbox />
    {:else}
      {#if error}<p class="feedback error" role="alert">{error}</p>{/if}
      {#if notice}<p class="feedback success" role="status">{notice}</p>{/if}
      {#if loading}<p role="status">Loading tasks…</p>
      {:else if !error || runs.length}
        <WorkflowRunsPanel runs={visible} {totalRuns} {filterQuery} {stateFilter} {selectedRun} {loadingDetail} {busy} readOnly={role === "viewer"} confirmRetries
          onFilterChange={value => filterQuery = value} onStateFilterChange={value => stateFilter = value}
          onInspectRun={id => void inspect(id)} onStopRun={id => void act("stop", id)}
          onRetryRun={id => void act("retry", id)} onDeleteRun={id => void act("delete", id)} />
        {#if nextOffset !== undefined}<button type="button" disabled={busy} onclick={() => void refresh(nextOffset)}>Load older runs</button>{/if}
      {/if}
    {/if}
  </div>
</section>

<style>
  .task-manager { display: grid; align-content: start; gap: var(--feature-gap, 0.75rem); }
  .task-content { min-width: 0; display: grid; gap: var(--feature-gap, 0.75rem); }
  .task-content > button { justify-self: start; }
  .task-manager .feature-header { display: flex; align-items: center; flex-wrap: wrap; gap: 0.4rem; }
  .feature-header h2 { margin-inline-end: auto; }
  @container feature (max-width: 32rem) {
    .task-manager .feature-header button { padding-inline: 0.4rem; font-size: 0.875rem; }
  }
</style>
