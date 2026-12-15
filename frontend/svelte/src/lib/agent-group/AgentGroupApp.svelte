<script lang="ts">
  import NoMatches from "../shell/NoMatches.svelte";
  import {
    createAgentGroupController,
    type AgentGroupRun,
    type AgentGroupView,
    type AgentGroupViewState,
  } from "./agent-group-api.ts";
  import {
    createAgentGroup, deleteAgentGroup, updateAgentGroup, type AgentGroupDraft,
  } from "./agent-group-mutations.ts";
  import AgentGroupEditorDrawer from "./AgentGroupEditorDrawer.svelte";
  import AgentGroupRoom from "./AgentGroupRoom.svelte";
  import AgentGroupSidebar from "./AgentGroupSidebar.svelte";
  import { createVisibilityPoller, getWindowVisibilityContext } from "../window-visibility.ts";

  const winVisibility = getWindowVisibilityContext();

  let { role = null }: { role?: "viewer" | "operator" | "owner" | null } = $props();

  let view = $state<AgentGroupViewState>({ kind: "loading" });
  let filterQuery = $state("");
  let selectedGroupId = $state<string | null>(null);
  let topicInput = $state("");
  let controller: ReturnType<typeof createAgentGroupController> | undefined;
  let editorOpen = $state(false);
  let editing = $state<AgentGroupView | null>(null);
  let showRoom = $state(false);
  let mutationBusy = $state(false);
  let mutationError = $state("");

  let isOwner = $derived(role === "owner");

  let visibleGroups = $derived.by<AgentGroupView[]>(() => {
    if (view.kind !== "ready") return [];
    const query = filterQuery.trim().toLowerCase();
    if (!query) return view.snapshot.groups;
    return view.snapshot.groups.filter((group) =>
      `${group.name} ${group.id} ${group.enabled ? "enabled" : "disabled"} ${group.members.map((m) => `${m.name} ${m.profile}`).join(" ")} ${group.runs[0]?.state ?? ""}`
        .toLowerCase().includes(query));
  });

  let selectedGroup = $derived.by<AgentGroupView | null>(() => {
    if (view.kind !== "ready") return null;
    if (selectedGroupId) {
      const exact = visibleGroups.find((group) => group.id === selectedGroupId);
      if (exact) return exact;
    }
    return visibleGroups[0] ?? null;
  });

  let activeRun = $derived.by<AgentGroupRun | null>(() => {
    if (!selectedGroup || selectedGroup.runs.length === 0) return null;
    return selectedGroup.runs.find((run) => run.state === "running") ?? selectedGroup.runs[0] ?? null;
  });

  let busy = $derived(view.kind === "loading" || (view.kind === "ready" && view.busyAction !== null));
  let running = $derived(activeRun?.state === "running");

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (view.snapshot.groups.length === 0) return "empty";
    return visibleGroups.length === 0 ? "no-filter-matches" : "ready";
  });

  function handleStart(event: Event) {
    event.preventDefault();
    if (!isOwner || !selectedGroup || !topicInput.trim() || busy) return;
    const topic = topicInput.trim();
    topicInput = "";
    void controller?.startRun(selectedGroup.id, topic);
  }

  function handleStop(runId: string) {
    if (isOwner && !busy) void controller?.stopRun(runId);
  }

  async function saveGroup(draft: AgentGroupDraft) {
    if (view.kind !== "ready" || mutationBusy) return;
    mutationBusy = true;
    mutationError = "";
    try {
      const signal = new AbortController().signal;
      if (draft.id) await updateAgentGroup(draft, view.snapshot.revision, signal);
      else await createAgentGroup(draft, signal);
      editorOpen = false;
      void controller?.refresh();
    } catch (cause) {
      mutationError = cause instanceof Error ? cause.message : "Could not save the agent group.";
    } finally {
      mutationBusy = false;
    }
  }

  async function removeGroup(group: AgentGroupView) {
    if (view.kind !== "ready" || mutationBusy) return;
    mutationBusy = true;
    mutationError = "";
    try {
      await deleteAgentGroup(group.id, view.snapshot.revision, new AbortController().signal);
      if (selectedGroupId === group.id) selectedGroupId = null;
      void controller?.refresh();
    } catch (cause) {
      mutationError = cause instanceof Error ? cause.message : "Could not delete the agent group.";
    } finally {
      mutationBusy = false;
    }
  }

  export function refresh() {
    if (isOwner) void controller?.refresh();
  }

  $effect(() => {
    if (!isOwner) {
      controller?.dispose();
      controller = undefined;
      return;
    }
    const next = createAgentGroupController((s) => { view = s; });
    controller = next;
    void next.refresh();
    return () => { next.dispose(); if (controller === next) controller = undefined; };
  });

  let windowVisible = $derived(winVisibility ? winVisibility.isWindowVisible() : true);

  // Live transcript: poll only while a run is in flight and the window/tab is visible.
  $effect(() => {
    if (!isOwner || !running || !windowVisible) return;
    const poller = createVisibilityPoller({
      intervalMs: 4000,
      onTick: () => { void controller?.poll(); },
      isWindowVisible: () => windowVisible,
      tickOnResume: true,
    });
    poller.start();
    return () => poller.stop();
  });
</script>

<section aria-labelledby="agent-group-title" aria-busy={isOwner && busy} data-agent-group-state={stateTag}>
  <header class="feature-header">
    <div class="ag-row">
      <h2 class="app-title" id="agent-group-title">Agent Groups</h2>
      {#if isOwner && view.kind === "ready"}<code class="ag-rev">rev {view.snapshot.revision}</code>{/if}
    </div>
    {#if isOwner}
      <div class="actions">
        {#if view.kind === "ready"}
          <button type="button" onclick={() => { editing = null; editorOpen = true; mutationError = ""; }}>New group</button>
        {/if}
        <button type="button" disabled={busy} onclick={refresh}>
          {view.kind === "loading" ? "Loading..." : "Refresh"}
        </button>
      </div>
    {/if}
  </header>

  {#if !isOwner}
    <p class="feedback pending" role="status">
      Owner role is required to inspect or run agent groups. Sign in from an Owner device to coordinate multi-agent discussions.
    </p>
  {:else if view.kind === "loading"}
    <p role="status">Loading agent groups...</p>
  {:else if view.kind === "error"}
    <p class="feedback error" role="alert">{view.message}</p>
  {:else}
    {#if view.notice}<p class="feedback ok" role="status">{view.notice}</p>{/if}
    {#if view.actionError}<p class="feedback error" role="alert">{view.actionError}</p>{/if}
    {#if mutationError}<p class="feedback error" role="alert">{mutationError}</p>{/if}

    {#if view.snapshot.groups.length === 0}
      <div class="ag-empty">
        <h3>Let your agents talk to each other</h3>
        <p>Group several Hermes profiles into one discussion. Each agent keeps its persona and replies in turn.</p>
        <button type="button" class="primary" onclick={() => { editing = null; editorOpen = true; }}>Create the first group</button>
      </div>
    {:else}
      <div class="ag-field" class:in-room={showRoom && !!selectedGroup}>
        <label for="ag-filter">Filter groups</label>
        <input id="ag-filter" type="search" bind:value={filterQuery} placeholder="Name, member or profile" />
      </div>

      {#if visibleGroups.length === 0}
        <NoMatches message={`No agent groups match "${filterQuery.trim()}".`} reset={() => { filterQuery = ""; }} />
      {:else}
        <div class="ag-workspace" class:in-room={showRoom && !!selectedGroup}>
          <AgentGroupSidebar groups={visibleGroups} selectedGroupId={selectedGroup?.id ?? null}
            onselect={(id) => { selectedGroupId = id; showRoom = true; }} />
          {#if selectedGroup}
            <button type="button" class="ag-back" onclick={() => { showRoom = false; }}>Back to groups</button>
            <AgentGroupRoom
              group={selectedGroup}
              run={activeRun}
              topic={topicInput}
              {busy}
              busyAction={view.busyAction}
              mutationBusy={mutationBusy}
              ontopic={(value) => { topicInput = value; }}
              onstart={handleStart}
              onstop={handleStop}
              onedit={() => { editing = selectedGroup; editorOpen = true; mutationError = ""; }}
              ondelete={() => void removeGroup(selectedGroup!)}
            />
          {/if}
        </div>
      {/if}
    {/if}
  {/if}
</section>

{#if editorOpen && view.kind === "ready"}
  <AgentGroupEditorDrawer
    group={editing}
    busy={mutationBusy}
    error={mutationError}
    onsubmit={(draft) => void saveGroup(draft)}
    onclose={() => { editorOpen = false; mutationError = ""; }}
  />
{/if}

<style>
  .ag-row { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; min-width: 0; }
  .ag-rev { font-size: 0.75rem; color: var(--muted); padding: 0.125rem 0.375rem; border: 1px solid var(--border); border-radius: 0.25rem; }
  .ag-field { display: grid; gap: 0.375rem; margin: 0.75rem 0; }
  .ag-field label { font-size: 0.875rem; font-weight: 600; color: var(--text); }
  .ag-field input { width: 100%; min-width: 0; }
  .ag-empty { display: grid; gap: 0.5rem; padding: 1rem; border: 1px solid var(--border); border-radius: 0.625rem; background: var(--surface); }
  .ag-empty h3 { margin: 0; }
  .ag-empty p { margin: 0; font-size: 0.875rem; }
  .ag-workspace { display: grid; grid-template-columns: minmax(13rem, 0.85fr) minmax(0, 1.9fr); gap: 0.75rem; align-items: start; }
  .ag-back { display: none; justify-self: start; }
  @container feature (max-width: 44rem) {
    .ag-workspace { grid-template-columns: minmax(0, 1fr); }
    .ag-field.in-room, .ag-workspace.in-room :global(.ag-sidebar),
    .ag-workspace:not(.in-room) :global(.ag-room) { display: none; }
    .ag-workspace.in-room .ag-back { display: inline-flex; margin-top: 0.5rem; }
  }
</style>
