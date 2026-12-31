<script lang="ts">
  import { tick } from "svelte";
  import type { AgentGroupRun, AgentGroupView } from "./agent-group-api.ts";
  import AgentGroupTranscript from "./AgentGroupTranscript.svelte";

  let {
    group, run, topic, busy, busyAction, mutationBusy,
    ontopic, onstart, onstop, onedit, ondelete,
  }: {
    group: AgentGroupView;
    run: AgentGroupRun | null;
    topic: string;
    busy: boolean;
    busyAction: "run" | "stop" | null;
    mutationBusy: boolean;
    ontopic: (value: string) => void;
    onstart: (event: Event) => void;
    onstop: (runId: string) => void;
    onedit: () => void;
    ondelete: () => void;
  } = $props();
  let confirming = $state(false);
  const uid = $props.id();
  let removeButton = $state<HTMLButtonElement>();
  let cancelButton = $state<HTMLButtonElement>();
  let pastRunId = $state("");
  let displayedRun = $derived(group.runs.find((item) => item.id === pastRunId) ?? run);
  let canDelete = $derived(!busy && !mutationBusy && run?.state !== "running");

  async function cancelDelete() {
    confirming = false;
    await tick();
    removeButton?.focus();
  }
</script>

<div class="ag-room" aria-label="Discussion room">
  <div class="ag-room-head">
    <div class="ag-row">
      <h3>{group.name}</h3>
      <span class="pill">{group.members.length} {group.members.length === 1 ? "agent" : "agents"}</span>
      <span class="pill">{group.maxRounds} {group.maxRounds === 1 ? "round" : "rounds"}</span>
    </div>
    <div class="actions">
      {#if confirming}
        <span>Delete {group.name}?</span>
        <button type="button" bind:this={cancelButton} onclick={cancelDelete}>Cancel</button>
        <button type="button" class="danger" disabled={!canDelete}
          onclick={() => { confirming = false; ondelete(); }}>Confirm delete</button>
      {:else}
        <button type="button" disabled={busy || mutationBusy} onclick={onedit}>Edit</button>
        <button type="button" class="danger" bind:this={removeButton} disabled={!canDelete}
          title={run?.state === "running" ? "Stop the active run before deleting this group" : undefined}
          onclick={async () => { confirming = true; await tick(); cancelButton?.focus(); }}>Delete</button>
      {/if}
    </div>
  </div>

  <form class="ag-topic-form" onsubmit={onstart}>
    <div class="field">
      <label for={`${uid}-topic`}>Discussion topic</label>
      <textarea
        id={`${uid}-topic`}
        rows="2"
        maxlength="4000"
        value={topic}
        disabled={!group.enabled || busy}
        placeholder={group.enabled ? "What should the group discuss?" : "This group is disabled"}
        oninput={(event) => ontopic(event.currentTarget.value)}
      ></textarea>
    </div>
    <div class="actions">
      <button type="submit" class="primary" disabled={!group.enabled || busy || mutationBusy || !topic.trim() || run?.state === "running"}
        onclick={() => { pastRunId = ""; }}>
        {busyAction === "run" ? "Starting..." : "Start run"}
      </button>
      {#if run?.state === "running"}
        <button type="button" class="danger" disabled={busy} onclick={() => onstop(run!.id)}>
          {busyAction === "stop" ? "Stopping..." : "Stop run"}
        </button>
      {/if}
    </div>
  </form>

  {#if displayedRun}
    {#if group.runs.length > 1}
      <label class="ag-history">
        <span>Discussion transcript</span>
        <select bind:value={pastRunId}>
          <option value="">{run?.state === "running" ? "Active run" : "Latest run"}</option>
          {#each group.runs.filter((item) => item.id !== run?.id || item.id === pastRunId) as item (item.id)}
            <option value={item.id}>{item.prompt}</option>
          {/each}
        </select>
      </label>
    {/if}
    <AgentGroupTranscript run={displayedRun} />
  {:else}
    <p class="ag-meta">No runs yet. Set a topic and start the first discussion.</p>
  {/if}
</div>

<style>
  .ag-room { padding: var(--feature-gap, 0.75rem); border: var(--feature-rule); border-radius: var(--feature-panel-radius); background: var(--feature-panel); display: grid; gap: var(--feature-gap); min-width: 0; overflow-wrap: anywhere; }
  .ag-room-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 0.5rem; flex-wrap: wrap; }
  .ag-row { display: flex; align-items: center; gap: 0.375rem; flex-wrap: wrap; min-width: 0; }
  .ag-topic-form { display: grid; gap: 0.5rem; }
  .ag-room-head h3 { overflow-wrap: anywhere; }
  .ag-topic-form .field { display: grid; min-width: 0; gap: 0.375rem; }
  .ag-topic-form textarea {
    width: 100%; min-width: 0; min-height: 6rem; resize: vertical;
    background: var(--panel-solid); color: var(--text); font: inherit;
    padding: 0.625rem; border: var(--feature-rule, 1px solid var(--border));
    border-radius: var(--ui-control-radius, 0.5rem);
  }
  .ag-meta { margin: 0; font-size: 0.8125rem; color: var(--muted); }
  .pill { font-size: .875em; color: var(--muted); }
  .pill + .pill::before { content: "· "; }
  .ag-topic-form label { font-weight: 600; }
  .ag-history { display: grid; gap: 0.375rem; font-weight: 600; min-width: 0; }
  .ag-history select { width: 100%; min-width: 0; white-space: nowrap; text-overflow: ellipsis; }
  button, select, textarea { transition: background-color var(--dur-fast) var(--ease-standard); }
  :is(button, select, textarea):focus-visible { outline: var(--focus-width) solid var(--accent); outline-offset: var(--focus-inset); }
</style>
