<script lang="ts">
  import "./ObservationPage.css";
  import type { AssistantState } from "./assistant-types";
  import { observedTurns, readState, statusLabels, workspaceAgents, type ObservedTurn, type WorkspaceAgent } from "./assistant-observations";
  import ObservationControls from "./ObservationControls.svelte";
  import ObservationState from "./ObservationState.svelte";
  import ObservationTime from "./ObservationTime.svelte";

  let { view, onRefresh, onSelectProfile, onInspect }: {
    view: AssistantState; onRefresh: () => void; onSelectProfile: (id: string | null) => void;
    onInspect?: (id: string) => void;
  } = $props();
  let workspace = $state(false);
  let kanban = $state(false);
  type Row = WorkspaceAgent & { turn?: ObservedTurn };
  let rows: Row[] = $derived.by(() => {
    if (workspace) return workspaceAgents(view);
    return observedTurns(view.messages, view.streaming).filter(t => t.assignment).map(turn => ({
      name: turn.name, detail: turn.prompt || "Original message unavailable", state: statusLabels[turn.status],
      updated: turn.updated, turn,
    })).reverse();
  });
  let columns = $derived([...new Set(rows.map(row => row.state))]);
  let complete = $derived(rows.filter(row => row.turn?.status === "completed").length);
  let loading = $derived(view.profilesStatus === "loading" || view.sessionsStatus === "loading");
  let access = $derived(workspace ? [readState(view.profilesStatus, "saved profiles"),
    loading ? "" : readState(view.localAgentsStatus, "local agents")].filter(Boolean).join(" ") : "");
</script>

{#snippet identity(row: Row)}
  <span class="agent-name"><span class="agent-badge" aria-hidden="true">{Array.from(row.name)[0]?.toUpperCase()}</span>
    <strong>{row.name}</strong></span>
{/snippet}

{#snippet task(row: Row)}
  <div>{row.detail}</div>
  {#if row.turn?.response}<div class="result">{row.turn.response}</div>{/if}
  {#if row.turn?.steps.length}
    <div class="result">Steps · {row.turn.steps.map(s => s.name + " (" + statusLabels[s.status] + ")").join(", ")}</div>
  {/if}
  {#if row.profileId}
    <button class="inline-action" type="button" aria-label={"Chat with " + row.name}
      disabled={view.streaming} onclick={() => onSelectProfile(row.profileId!)}>Use in chat</button>
  {:else if row.turn && onInspect}
    <button class="inline-action" type="button" onclick={() => onInspect?.(row.turn!.id)}>Inspect assignment</button>
  {/if}
{/snippet}

<div class="observation-page" role="region" aria-label="Agents">
  <div class="observation-content">
    <ObservationControls bind:workspace bind:kanban {loading} {onRefresh} />
    {#if access}<p class="summary-line" role="status">{access}</p>{/if}
    {#if !rows.length}
      {#if !access}
        <div class="empty-state">
          <p role="status">{workspace ? "No saved profiles or local agents are available." : "No agent assignments in this chat."}</p>
          {#if !workspace}<button type="button" class="inline-action" onclick={() => workspace = true}>Browse workspace</button>{/if}
        </div>
      {/if}
    {:else}
      <p class="summary-line" role="status">
        {#if workspace}Saved profiles and local sessions
        {:else}{view.activeThreadTitle || "This chat"} · {complete} of {rows.length} completed{/if}
      </p>
      {#if kanban}
        <div class="columns">
          {#each columns as column}
            {@const group = rows.filter(row => row.state === column)}
            <div>
              <h3>{column} <small>{group.length}</small></h3>
              {#each group as row}
                <article>
                  {@render identity(row)}
                  {@render task(row)}
                  {#if row.updated}<ObservationTime value={row.updated} />{/if}
                </article>
              {/each}
            </div>
          {/each}
        </div>
      {:else}
        <table aria-label={workspace ? "Workspace agents" : "Agent assignments"}>
          <thead>
            <tr><th scope="col">Agent</th><th scope="col">{workspace ? "Source" : "Task"}</th>
              <th scope="col">Status</th><th scope="col">{workspace ? "Last seen" : "Updated"}</th></tr>
          </thead>
          <tbody>
            {#each rows as row}
              <tr>
                <th scope="row">{@render identity(row)}</th>
                <td class="task">{@render task(row)}</td>
                <td>{#if row.turn}<ObservationState status={row.turn.status} />{:else}{row.state}{/if}</td>
                <td><ObservationTime value={row.updated} /></td>
              </tr>
            {/each}
          </tbody>
        </table>
      {/if}
    {/if}
  </div>
</div>

<style>
  .columns { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 13em), 1fr)); gap: var(--feature-gap); }
  .columns > div { min-width: 0; }
  h3 { font-size: 1em; }
  small { color: var(--muted); font-weight: 400; margin-inline-start: 0.3em; }
  article { display: grid; gap: 0.45em; padding: var(--feature-gap); border-radius: var(--feature-panel-radius);
    margin-block: var(--feature-gap); background: var(--feature-panel); }
  .agent-name { display: flex; align-items: center; gap: 0.5em; }
  .result { color: var(--muted); font-size: 0.92em; margin-top: 0.35em; }
  table { border-collapse: collapse; width: 100%; table-layout: fixed; }
  tr { border-block-end: var(--feature-rule); }
  td, th { text-align: start; vertical-align: top; padding: 0.9em 0.6em 0.9em 0; }
  thead th { color: var(--muted); font-weight: 400; font-size: 0.93em; }
  thead th:nth-child(2) { width: 39%; }
  tr > :last-child { padding-right: 0; text-align: end; }
  @container observations (max-width: 43rem) {
    table, tbody { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    tr { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 0.5em; padding-block: var(--feature-gap); }
    td, th { padding: 0; min-width: 0; }
    .task, tr > :last-child { grid-column: 1 / -1; text-align: start; }
    .task { grid-row: 2; }
    td:nth-child(3) { grid-area: 1 / 2; }
  }
</style>
