<script lang="ts">
  import { tick, untrack } from "svelte";
  import NoMatches from "../shell/NoMatches.svelte";
  import { deleteWinStateKey, getWinState, setWinState } from "../shell/window-feature-state";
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

  let { role = null, winId }: { role?: "viewer" | "operator" | "owner" | null; winId?: string } = $props();
  const uid = $props.id();
  type RoomDrafts = { topics: Record<string, string>; group: string | null; showRoom: boolean; filterQuery: string };

  let view = $state<AgentGroupViewState>({ kind: "loading" });
  let filterQuery = $state("");
  let selectedGroupId = $state<string | null>(null);
  let topics = $state<Record<string, string>>({});
  let space = $state<HTMLDivElement>();
  let controller: ReturnType<typeof createAgentGroupController> | undefined;
  let editorOpen = $state(false);
  let editing = $state<AgentGroupView | null>(null);
  let editorRevision = 0;
  let showRoom = $state(false);
  let mutationBusy = $state(false);
  let mutationError = $state("");
  let mutation: AbortController | undefined;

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
  let hasRunningGroup = $derived(view.kind === "ready" && view.snapshot.groups.some((group) =>
    group.runs.some((run) => run.state === "running")));

  let stateTag = $derived.by(() => {
    if (!isOwner) return "owner-only";
    if (view.kind !== "ready") return view.kind;
    if (view.snapshot.groups.length === 0) return "empty";
    return visibleGroups.length === 0 ? "no-filter-matches" : "ready";
  });

  async function handleStart(event: Event) {
    event.preventDefault();
    if (!isOwner || !selectedGroup?.enabled || running || busy || mutationBusy) return;
    const id = selectedGroup.id;
    const draft = topics[id];
    const topic = draft?.trim();
    if (!topic) return;
    if (await controller?.startRun(id, topic) && topics[id] === draft) delete topics[id];
  }

  function handleStop(runId: string) {
    if (isOwner && !busy) void controller?.stopRun(runId);
  }

  function openEditor(group: AgentGroupView | null) {
    if (view.kind !== "ready" || busy || mutationBusy) return;
    editing = group;
    editorRevision = view.snapshot.revision;
    mutationError = "";
    editorOpen = true;
  }

  async function saveGroup(draft: AgentGroupDraft) {
    if (!isOwner || view.kind !== "ready" || mutationBusy) return;
    mutationBusy = true;
    mutationError = "";
    const request = (mutation = new AbortController());
    try {
      const saved = draft.id
        ? await updateAgentGroup(draft, editorRevision, request.signal)
        : await createAgentGroup(draft, request.signal);
      if (request.signal.aborted) return;
      if (!draft.id) {
        selectedGroupId = saved.id;
        filterQuery = "";
        showRoom = true;
      }
      editorOpen = false;
      await controller?.refresh();
      await tick();
      const back = space?.querySelector<HTMLButtonElement>(".ag-back");
      if (back?.getClientRects().length) back.focus();
      else space?.querySelector<HTMLButtonElement>(".ag-group-btn.selected")?.focus();
    } catch (cause) {
      if (!request.signal.aborted) mutationError = cause instanceof Error ? cause.message : "Could not save the agent group.";
    } finally {
      if (mutation === request) { mutation = undefined; mutationBusy = false; }
    }
  }

  async function removeGroup(group: AgentGroupView) {
    if (!isOwner || view.kind !== "ready" || busy || mutationBusy || group.runs.some((run) => run.state === "running")) return;
    mutationBusy = true;
    mutationError = "";
    const request = (mutation = new AbortController());
    try {
      await deleteAgentGroup(group.id, view.snapshot.revision, request.signal);
      if (request.signal.aborted) return;
      delete topics[group.id];
      if (selectedGroupId === group.id) { selectedGroupId = null; showRoom = false; }
      await controller?.refresh();
    } catch (cause) {
      if (!request.signal.aborted) mutationError = cause instanceof Error ? cause.message : "Could not delete the agent group.";
    } finally {
      if (mutation === request) { mutation = undefined; mutationBusy = false; }
    }
  }

  export function refresh() {
    if (isOwner && !busy && !mutationBusy) void controller?.refresh();
  }

  $effect(() => {
    if (!isOwner) {
      topics = {}; selectedGroupId = null; filterQuery = ""; showRoom = false;
      editorOpen = false; editing = null; view = { kind: "loading" };
      deleteWinStateKey(winId, "agent-group.rooms");
      controller?.dispose();
      controller = undefined;
      return;
    }
    const saved = getWinState<RoomDrafts>(winId, "agent-group.rooms", { topics: {}, group: null, showRoom: false, filterQuery: "" });
    topics = saved.topics;
    selectedGroupId = saved.group;
    showRoom = saved.showRoom;
    filterQuery = saved.filterQuery;
    const next = createAgentGroupController((s) => { view = s; });
    controller = next;
    void next.refresh();
    return () => {
      next.dispose();
      mutation?.abort(); mutation = undefined; mutationBusy = false;
      if (controller === next) controller = undefined;
    };
  });

  $effect(() => {
    if (isOwner) setWinState(winId, "agent-group.rooms", {
      topics: $state.snapshot(topics), group: selectedGroupId, showRoom, filterQuery,
    });
  });

  let windowVisible = $derived(winVisibility ? winVisibility.isWindowVisible() : true);

  // Live transcript: poll only while a run is in flight and the window/tab is visible.
  $effect(() => {
    if (!isOwner || !hasRunningGroup || !windowVisible || busy || mutationBusy) return;
    const poller = createVisibilityPoller({
      intervalMs: 4000,
      onTick: () => { void controller?.poll(); },
      isWindowVisible: () => windowVisible,
      tickOnResume: true,
    });
    poller.start();
    untrack(() => { void controller?.poll(); });
    return () => poller.stop();
  });
</script>

<section aria-labelledby={`${uid}-title`} aria-busy={isOwner && busy} data-agent-group-state={stateTag}>
  <header class="feature-header">
    <div class="ag-row">
      <h2 class="app-title" id={`${uid}-title`}>Agent Groups</h2>
      {#if isOwner && view.kind === "ready"}<span class="ag-count">{view.snapshot.groups.length} {view.snapshot.groups.length === 1 ? "group" : "groups"}</span>{/if}
    </div>
    {#if isOwner}
      <div class="actions">
        {#if view.kind === "ready"}
          <button type="button" class="primary" disabled={busy || mutationBusy} onclick={() => openEditor(null)}>New group</button>
        {/if}
        <button type="button" disabled={busy || mutationBusy} onclick={refresh}>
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
    {#if mutationError && !editorOpen}<p class="feedback error" role="alert">{mutationError}</p>{/if}

    {#if view.snapshot.groups.length === 0}
      <div class="ag-empty">
        <h3>Let your agents talk to each other</h3>
        <p>Group several Hermes profiles into one discussion. Each agent keeps its persona and replies in turn.</p>
        <button type="button" class="primary" onclick={() => openEditor(null)}>Create the first group</button>
      </div>
    {:else}
      <div class="ag-field field" class:in-room={showRoom && !!selectedGroup}>
        <label for={`${uid}-filter`}>Filter groups</label>
        <input id={`${uid}-filter`} type="search" bind:value={filterQuery} placeholder="Name, member or profile" />
      </div>

      {#if visibleGroups.length === 0}
        <NoMatches message={`No agent groups match "${filterQuery.trim()}".`} reset={() => { filterQuery = ""; }} />
      {:else}
        <div bind:this={space} class="ag-workspace" class:in-room={showRoom && !!selectedGroup}>
          <AgentGroupSidebar groups={visibleGroups} selectedGroupId={selectedGroup?.id ?? null}
            onselect={async (id) => {
              selectedGroupId = id;
              showRoom = true;
              await tick();
              space?.querySelector<HTMLButtonElement>(".ag-back")?.focus();
            }} />
          {#if selectedGroup}
            <button type="button" class="ag-back" onclick={async () => {
              showRoom = false;
              await tick();
              space?.querySelector<HTMLButtonElement>(".ag-group-btn.selected")?.focus();
            }}>Back to groups</button>
            {#key selectedGroup.id}
            <AgentGroupRoom
              group={selectedGroup}
              run={activeRun}
              topic={topics[selectedGroup.id] ?? ""}
              {busy}
              busyAction={view.busyAction}
              mutationBusy={mutationBusy}
              ontopic={(value) => { if (selectedGroup) topics[selectedGroup.id] = value; }}
              onstart={handleStart}
              onstop={handleStop}
              onedit={() => openEditor(selectedGroup)}
              ondelete={() => void removeGroup(selectedGroup!)}
            />
            {/key}
          {/if}
        </div>
      {/if}
    {/if}
  {/if}
</section>

{#if isOwner && editorOpen && view.kind === "ready"}
  <AgentGroupEditorDrawer
    group={editing}
    busy={mutationBusy}
    error={mutationError}
    onsubmit={(draft) => void saveGroup(draft)}
    onclose={() => { editorOpen = false; mutationError = ""; }}
  />
{/if}

<style>
  .ag-row { display: flex; align-items: center; gap: .5rem; flex-wrap: wrap; min-width: 0; }
  .ag-count { color: var(--muted); }
  .ag-field { display: grid; gap: .375rem; margin: var(--feature-gap) 0; }
  .ag-field label { font-weight: 600; }
  .ag-field input { width: 100%; }
  .ag-empty { display: grid; gap: .5rem; padding: var(--feature-gap, 0.75rem); }
  .ag-empty p { margin: 0; }
  .ag-workspace { display: grid; grid-template-columns: minmax(13rem, var(--feature-sidebar-width)) minmax(0, 1fr); gap: var(--feature-gap); align-items: start; }
  .ag-back { display: none; justify-self: start; }
  @container feature (max-width: 44rem) {
    .ag-workspace { grid-template-columns: minmax(0, 1fr); }
    .ag-field.in-room, .ag-workspace.in-room :global(.ag-sidebar),
    .ag-workspace:not(.in-room) :global(.ag-room) { display: none; }
    .ag-workspace.in-room .ag-back { display: inline-flex; margin-top: .5rem; }
  }
  button { transition: background-color var(--dur-fast) var(--ease-standard); }
  button:focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
